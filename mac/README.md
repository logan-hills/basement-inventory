# NovaScan for Mac

A small native Mac app (AppKit and WebKit, no other libraries) that shows the same screens as www.novascanapp.com in their
computer layout. The screens are the built website, copied inside the app, so a new feature needs a new build, like the iPhone app.

- `npm run mac` builds the website and copies it into `NovaScan/web`. Run it before opening the project.
- Open `NovaScan.xcodeproj` in Xcode, pick the team under Signing & Capabilities, then Product → Archive → Distribute App → App Store Connect.
- The bundle ID is the iPhone app's (`com.basementinventory.app`), so both live on one App Store page. Raise Build (`CURRENT_PROJECT_VERSION`) for every upload.
- `src/lib/macApp.ts` is the page's side of the bridge, `NovaScan/Bridge.swift` the Mac's side: the print window (paper set to the label size) and Bluetooth label printers. Downloads, file pickers, pop-up questions and the camera are in `MainWindow.swift`.
- `.github/workflows/mac.yml` builds it on a Mac and opens it with `-selftest`, which checks the screens, server, downloads and a 2 × 1 in test label.
