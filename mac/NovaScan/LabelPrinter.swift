import CoreBluetooth

/// Talks to a Bluetooth label printer, for Direct print. The page makes the print job (src/lib/directPrint.ts) and this
/// carries it to the printer in small pieces, waiting for the printer so a long batch never gets ahead of it.
final class LabelPrinter: NSObject {
    struct Found { let id: UUID; let name: String }
    struct Problem: LocalizedError { let errorDescription: String?; init(_ text: String) { errorDescription = text } }
    typealias Done = (Error?) -> Void

    /// Where common label and receipt printers take print jobs, tried first.
    private static let printerServices = ["18F0", "FF00", "FFE0", "FEE7", "AE30", "49535343-FE7D-4AE5-8FA9-9FAFD205E455", "E7810A71-73AE-499D-8C15-FAA9AEF0C3F2"].map { CBUUID(string: $0) }
    /// Every device has these (its name, model and battery). They're never the print spot.
    private static let notPrinting = ["1800", "1801", "180A", "180F"].map { CBUUID(string: $0) }
    private static let piece = 180

    var onLost: (() -> Void)?
    private(set) var found: [Found] = []

    private var central: CBCentralManager?
    private var whenReady: [Done] = []
    private var peripheral: CBPeripheral?
    private var spot: CBCharacteristic?
    private var servicesLeft = 0
    private var connecting: Done?
    private var timeout: DispatchWorkItem?

    private var job = Data()
    private var sent = 0
    private var writing: Done?

    // MARK: Asked by the page

    func search(_ done: @escaping Done) {
        ready { error in
            if let error { return done(error) }
            self.found = []
            self.central?.scanForPeripherals(withServices: nil)
            done(nil)
        }
    }

    func stopSearch() { if central?.state == .poweredOn { central?.stopScan() } }

    func connect(id: UUID?, _ done: @escaping Done) {
        ready { error in
            if let error { return done(error) }
            guard let id, let p = self.central?.retrievePeripherals(withIdentifiers: [id]).first else {
                return done(Problem("We couldn't find that printer. Turn it on and look for it again."))
            }
            self.disconnect()
            self.connecting = done
            self.peripheral = p
            p.delegate = self
            self.central?.connect(p)
            let late = DispatchWorkItem { [weak self] in self?.failed("The printer didn't answer. Make sure it's on, close by, and not connected to a phone.") }
            self.timeout = late
            DispatchQueue.main.asyncAfter(deadline: .now() + 12, execute: late)
        }
    }

    func write(_ data: Data, _ done: @escaping Done) {
        guard spot != nil, peripheral?.state == .connected else { return done(Problem("Connect your printer first.")) }
        guard writing == nil else { return done(Problem("The printer is still busy with the last label.")) }
        guard !data.isEmpty else { return done(nil) }
        job = data
        sent = 0
        writing = done
        next()
    }

    func disconnect() {
        let old = peripheral
        clear(Problem("The printer was disconnected."))
        if let old { central?.cancelPeripheralConnection(old) }
    }

    // MARK: Inside

    /// Runs `then` once Bluetooth is on and allowed. The first time, the Mac asks the seller for permission here.
    private func ready(_ then: @escaping Done) {
        if central == nil { central = CBCentralManager(delegate: self, queue: .main) }
        whenReady.append(then)
        settle()
    }

    private func settle() {
        guard let state = central?.state, state != .unknown, state != .resetting else { return }
        let error: Problem?
        switch state {
        case .poweredOn: error = nil
        case .unauthorized: error = Problem("NovaScan isn't allowed to use Bluetooth yet. Open System Settings, Privacy & Security, Bluetooth, and turn on NovaScan.")
        case .poweredOff: error = Problem("Bluetooth is off on this Mac. Turn it on in System Settings, then try again.")
        default: error = Problem("This Mac can't use Bluetooth.")
        }
        let waiting = whenReady
        whenReady = []
        waiting.forEach { $0(error) }
    }

    /// Forgets the printer and answers anyone still waiting on it.
    private func clear(_ reason: Problem) {
        timeout?.cancel()
        timeout = nil
        peripheral?.delegate = nil
        peripheral = nil
        spot = nil
        let waiting = [connecting, writing].compactMap { $0 }
        connecting = nil
        writing = nil
        waiting.forEach { $0(reason) }
    }

    private func failed(_ text: String) {
        let old = peripheral
        clear(Problem(text))
        if let old { central?.cancelPeripheralConnection(old) }
    }

    private func next() {
        guard let p = peripheral, let spot, writing != nil else { return }
        guard sent < job.count else {
            let done = writing
            writing = nil
            job = Data()
            done?(nil)
            return
        }
        let end = min(sent + Self.piece, job.count)
        let part = job.subdata(in: sent..<end)
        sent = end
        if spot.properties.contains(.write) {
            p.writeValue(part, for: spot, type: .withResponse) // didWriteValueFor sends the next piece
        } else {
            p.writeValue(part, for: spot, type: .withoutResponse)
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.025) { [weak self] in self?.next() }
        }
    }

    private func pickSpot(_ p: CBPeripheral) {
        let services = (p.services ?? []).filter { !Self.notPrinting.contains($0.uuid) }
        let ordered = services.filter { Self.printerServices.contains($0.uuid) } + services.filter { !Self.printerServices.contains($0.uuid) }
        spot = ordered.lazy.flatMap { $0.characteristics ?? [] }.first { $0.properties.contains(.write) || $0.properties.contains(.writeWithoutResponse) }
        guard spot != nil else { return failed("That Bluetooth device has no place to send print jobs.") }
        timeout?.cancel()
        timeout = nil
        let done = connecting
        connecting = nil
        done?(nil)
    }
}

extension LabelPrinter: CBCentralManagerDelegate {
    func centralManagerDidUpdateState(_ central: CBCentralManager) {
        settle()
        if central.state != .poweredOn, peripheral != nil {
            clear(Problem("Bluetooth turned off."))
            onLost?()
        }
    }

    func centralManager(_ central: CBCentralManager, didDiscover p: CBPeripheral, advertisementData ad: [String: Any], rssi: NSNumber) {
        // Phones, TVs and headphones nearby often have no name. A printer always has one.
        guard let name = ad[CBAdvertisementDataLocalNameKey] as? String ?? p.name, !name.isEmpty,
              !found.contains(where: { $0.id == p.identifier }) else { return }
        found.append(Found(id: p.identifier, name: name))
    }

    func centralManager(_ central: CBCentralManager, didConnect p: CBPeripheral) { p.discoverServices(nil) }

    func centralManager(_ central: CBCentralManager, didFailToConnect p: CBPeripheral, error: Error?) {
        if p == peripheral { failed("The printer didn't connect. Turn it off and on, then try again.") }
    }

    func centralManager(_ central: CBCentralManager, didDisconnectPeripheral p: CBPeripheral, error: Error?) {
        guard p == peripheral else { return }
        clear(Problem("The printer disconnected. Turn it on and connect again."))
        onLost?()
    }
}

extension LabelPrinter: CBPeripheralDelegate {
    func peripheral(_ p: CBPeripheral, didDiscoverServices error: Error?) {
        let services = p.services ?? []
        servicesLeft = services.count
        if services.isEmpty { return failed("That Bluetooth device has no place to send print jobs.") }
        services.forEach { p.discoverCharacteristics(nil, for: $0) }
    }

    func peripheral(_ p: CBPeripheral, didDiscoverCharacteristicsFor service: CBService, error: Error?) {
        servicesLeft -= 1
        if servicesLeft == 0 { pickSpot(p) }
    }

    func peripheral(_ p: CBPeripheral, didWriteValueFor c: CBCharacteristic, error: Error?) {
        if let error {
            let done = writing
            writing = nil
            done?(error)
        } else {
            next()
        }
    }
}
