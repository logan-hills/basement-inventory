import type { Lesson } from './types'

// Founder shop only: the dynamicdazzle.com website sync. Listed in FOUNDER_LESSONS, so other sellers never see it.
const lesson: Lesson = {
  id: 'onlineshop', title: 'Sell on your website with the online shop sync', track: 'Sell', icon: 'trend',
  why: 'Your website and your lives share one shelf, so nothing sells twice and you never type stock in two places.',
  outcomes: [
    'Explain what the sync does every 5 minutes, in both directions',
    'Switch a piece on and off for dynamicdazzle.com from its item page',
    'Understand "free to sell" and why the website count can be lower than your tags',
    'Find a website order in Orders and pick, pack and ship it like a live sale',
    'Read the Online shop page in Settings and fix the common messages',
    'Plan which pieces belong online and which stay live-only',
  ],
  route: { to: '/settings/online', label: 'Open Online shop' },
  queen: {
    welcome: "Some of our buyers can't make it to a live. They're at work, at church, putting babies to bed. The website lets them shop with us anyway, and this sync keeps it honest: what they see online is what's really on our shelf.",
    signoff: "Put your best sellers online and let them work for you while you sleep. Then come back to the live and give the people who show up something special. Both doors, one shelf, no oversold pieces. That's how we grow.",
  },
  covers: ['supabase/functions/online-store-sync/index.ts', 'supabase/035_online_store.sql', 'src/lib/onlineStore.ts', 'src/components/OnlineStoreCard.tsx', 'src/components/OnlinePicker.tsx', 'src/pages/Inventory.tsx', 'supabase/040_vip_store.sql'],
  updated: '2026-12-27',
  slides: [
    // ---------- Module 1 ----------
    { chapter: 'Module 1 · One shelf, two doors', kind: 'learn', title: 'Why the website needs the app', nova: 'One shelf, two front doors. I keep them both honest.',
      text: 'You sell in two places now: on Facebook Live, and in the shop on dynamicdazzle.com. Both sell from the same bins in the basement. Without a link between them, you would have to change the website by hand every time a live sold something, and change NovaScan by hand every time the website did. Miss one update and you sell the same purse twice: once to a live buyer at 7:15 and once to a website buyer at 7:16. Then somebody gets a refund and an apology instead of a purse. The online shop sync does that bookkeeping for you. NovaScan is the boss of stock. The website shows what NovaScan says is free, and website orders come straight back into NovaScan.',
      term: { word: 'Sync', meaning: 'Short for "synchronize": two places checking each other and copying changes so they agree. Here, NovaScan and your GoDaddy website shop.' } },
    { kind: 'learn', title: 'What happens every 5 minutes', text: 'Every 5 minutes, all day and night, NovaScan does two jobs in this order. First it brings in orders: it asks the website for any new orders and adds each one to Orders, with the buyer\'s name, email and address, and one line per piece. Second it sends out stock: for every piece you switched to Sell online, it works out how many are free to sell and sets the website to that number. Orders always come in first, so the stock it sends out already counts what was just bought online.',
      visual: { type: 'flow', caption: 'One run of the sync, about every 5 minutes.', steps: [
        { label: 'Website orders in', note: 'New orders land in Orders' },
        { label: 'Count what\'s free', note: 'Tags on the shelf minus pieces owed' },
        { label: 'New listings made', note: 'For pieces just switched on' },
        { label: 'Website stock set', note: 'Matches NovaScan exactly' },
      ] },
      tip: 'Five minutes is the fastest GoDaddy allows, because the website can\'t call NovaScan the moment an order is placed. NovaScan has to ask. For a home business, five minutes is plenty.' },
    { kind: 'learn', title: 'Which pieces go online', text: 'Only the pieces you switch on. Every variation has its own Sell online switch on its item page, and every switch starts off. That keeps the website tidy and lets you hold pieces back for a live: a new drop you want to reveal on camera, $2 Tuesday deals, or pieces priced only for the live crowd. Free items on Live # 100 never go online, because they belong to live buyers who claim them from the replay.',
      visual: { type: 'compare', style: 'plain', caption: 'A simple way to decide.', left: { title: 'Good for the website', items: ['Steady sellers you restock', 'Pieces with a clear photo', 'Items that ship easily', 'Leftovers after a live'] }, right: { title: 'Keep live-only', items: ['A surprise drop for Tuesday', '$2 deals and bundles', 'Free items (Live # 100)', 'One-of-a-kind pieces you want to show on camera first'] } },
      queen: "Your live is still the party. Don't put the surprise on the website the night before. Let the live crowd see it first, then put the leftovers online the next morning." },
    { kind: 'quiz', q: 'You just received 6 new handbags. Will they show up on dynamicdazzle.com on their own?', options: ['Yes, every new item goes online', 'No, only after you switch on Sell online for that variation', 'Only if they cost more than $20'], answer: 1, why: 'Every Sell online switch starts off. You choose what goes on the website, piece by piece.' },

    // ---------- Module 2 ----------
    { chapter: 'Module 2 · Put a piece on your website', kind: 'howto', title: 'Switch a piece on', text: 'Here is the whole thing, start to finish. It takes about thirty seconds a piece.',
      steps: [
        { title: 'Open the item', detail: 'Go to Stock and tap the item, or scan one of its tags. The item page opens with a card for each variation.', example: 'You scan 4821-003 and the page for Gold chain crossbody opens.' },
        { title: 'Check the price and photo', detail: 'The website uses the variation\'s regular Price (not the yellow sale price) and the first photo. No price, no listing: the app waits until there is one.' },
        { title: 'Tick Sell online at dynamicdazzle.com', detail: 'It sits just above the Price boxes on each variation. A message pops up: It goes on your website within 5 minutes.', screen: { title: '#4821 Black · 3 in stock', rows: ['☑ Sell online at dynamicdazzle.com', 'Going on your website at the next sync (within 5 minutes).'], buttons: ['Print tags', 'Sale tags'] } },
        { title: 'Wait for the next sync', detail: 'Within 5 minutes the line under the switch changes to On your website · 3 for sale · updated just now. The product now lives in your GoDaddy shop, with its Live # as the SKU code.' },
        { title: 'Look at it on the website', detail: 'Open dynamicdazzle.com/shop and find it. Check the title, photo and price look the way you want.' },
      ],
      tip: 'Each variation is its own listing. A handbag in Black, Tan and Red is three switches and three website products, so each color carries its own stock.' },
    { kind: 'learn', title: 'Two sales channels: Website shop and VIP store', text: 'Every piece can sell in two places. The Website shop is dynamicdazzle.com/shop: anyone can buy there. The VIP store sits behind the VIP Blacq login, so only approved members see it. Pick one channel, or both. A VIP-only piece never goes to GoDaddy at all, so it can never show up on the public shop, in its search or in its categories. When a member claims a VIP piece, an open order lands in Orders and holds the stock, so your shelf count and the website both see it right away, and LaVerne invoices the member.',
      visual: { type: 'compare', style: 'plain', left: { title: 'Website shop', items: ['Anyone can buy', 'Paid at checkout on dynamicdazzle.com', 'Order drops into NovaScan by itself'] }, right: { title: 'VIP store', items: ['Only VIP Blacq members see it', 'Member claims it, LaVerne invoices', 'Claim holds the stock as an open order'] } },
      queen: 'Save something special for your VIPs. A first look at a new drop makes a member feel like family.' },
    { kind: 'howto', title: 'The fast way: many pieces from one screen', text: 'Putting a whole new drop online? Skip opening each item. Settings has one screen for it, and only the shop owner sees it: your team members never get the sales channel switches.',
      steps: [
        { title: 'Open Settings, then Online shop', detail: 'Below the sync status card is a card called Put pieces on your website or VIP store.' },
        { title: 'Type a name or a Live #', detail: 'Type crossbody, or 4821. Every match that is not selling online yet shows up, with its price and how many are on the shelf.', example: 'You type tote and see #3105 Canvas tote $18.00 · 4 on the shelf.' },
        { title: 'Tick Website, VIP store or both', detail: 'The piece moves down to Selling online now. Do the next one. A piece with no price will not switch on: give it a price first.', screen: { title: 'Put pieces on your website or VIP store', rows: ['#3105 Canvas tote · $18.00 · 4 on the shelf', '☑ Website   ☐ VIP store', 'Selling online now (1)'], buttons: [] } },
        { title: 'Take one off the same way', detail: 'Untick its box in the Selling online now list. At the next sync the website shows 0 for it; a VIP piece leaves the VIP store at once.' },
      ] },
    { kind: 'howto', title: 'Many at once from the Stock page', text: 'Already looking at your Stock list? Tick the pieces right there. This is the quickest way to send a whole new drop online, and only the owner account sees it.',
      steps: [
        { title: 'Tick the pieces', detail: 'On Stock, tick the box on each piece. Use Select all to grab everything on screen, after a search or a category tap.', example: 'You tap the Handbags category, then Select all 14.' },
        { title: 'Tap More, then Sales channels', detail: 'The gold bar at the bottom shows how many you ticked. Open More and choose Sales channels.' },
        { title: 'Choose for each channel', detail: 'For Website shop and for VIP store, pick Leave as is, Sell here, or Stop selling here, then tap Save sales channels. A note says how many changed, and how many were skipped because they are free or have no price yet.', screen: { title: 'Sales channels · 14 selected', rows: ['Website shop: Leave as is · Sell here · Stop selling here', 'VIP store: Leave as is · Sell here · Stop selling here'], buttons: ['Save sales channels'] } },
        { title: 'One piece at a time', detail: 'On an item page (Edit details), each variation has a Where it sells box with two switches: Sell online at dynamicdazzle.com and Sell in the VIP store.' },
      ] },
    { kind: 'quiz', q: 'You want a new handbag that only VIP Blacq members can see. What do you switch on?', options: ['Sell online at dynamicdazzle.com', 'Sell in the VIP store only', 'Both switches'], answer: 1, why: 'VIP store only keeps it off the public website completely. Both would put it on the public shop too.' },
    { kind: 'tap', title: 'Practice', prompt: 'You want the Tan crossbody on your website. Tap the right control.', screen: { title: '#2290 Tan · 2 in stock', rows: ['Where it sells'], buttons: ['Print tags', 'Move to bin', 'More', 'Sell online at dynamicdazzle.com'] }, answer: 'Sell online at dynamicdazzle.com', hint: 'The switch with the website name on it.' },
    { kind: 'learn', title: 'Take a piece off the website', text: 'Untick the switch. At the next sync the website count for that piece goes to 0, so nobody can buy it, and the listing stays in GoDaddy in case you want it back later. Tick it again any time and the stock comes right back. You might take a piece off before a live where you plan to feature it, then switch it back on the next morning for the leftovers.',
      example: 'Saturday night you untick the Gold chain crossbody so the Tuesday live gets first pick. Wednesday morning you tick it again. Whatever is left on the shelf shows up online by 9:05.' },
    { kind: 'order', title: 'Put it in order', prompt: 'Tap the steps to put a piece on the website.', steps: ['Open the item from Stock or by scanning a tag', 'Check the price and photo', 'Tick Sell online at dynamicdazzle.com', 'Wait for the next sync', 'Check it on dynamicdazzle.com/shop'] },

    // ---------- Module 3 ----------
    { chapter: 'Module 3 · Free to sell', kind: 'learn', title: 'Why the website number can be lower than your tags', text: 'The website does not just count your tags. It counts what is free to sell: tags on the shelf, minus pieces you already owe to buyers on open orders that haven\'t been picked yet. That includes live orders you uploaded and website orders that came in. The moment a live sales sheet is uploaded, those pieces stop showing online, even though they are still sitting in the bin. That is what keeps a website buyer from paying for a purse a live buyer already claimed.',
      visual: { type: 'stats', caption: 'Gold chain crossbody, the morning after a live.', stats: [
        { value: '5', label: 'Tags in the bin' },
        { value: '2', label: 'Owed to live buyers' },
        { value: '3', label: 'Shown on the website' },
      ] },
      term: { word: 'Free to sell', meaning: 'In-stock tags minus pieces still owed on open orders (live and website) that haven\'t been picked. This is the number the website shows.' } },
    { kind: 'number', title: 'Work it out', q: 'You have 8 tags of a scarf in stock. Last night\'s live sold 3 and the website sold 1, and none are picked yet. How many does the website show after the next sync?', answer: 4, hint: '8 tags minus the 4 pieces you owe.', why: '8 − 3 − 1 = 4. Once you pick those 4 pieces, their tags leave the shelf and the owed count drops to 0, so the website still shows 4.' },
    { kind: 'learn', title: 'What happens when you pick, damage or restock', text: 'Everything you already do in NovaScan flows through the same number, so you never touch the website. Picking a piece moves its tag off the shelf and off the owed list at the same time, so the website count doesn\'t change. Damaging a piece out takes a tag away, and the website drops by one. Adding more pieces on the item page or receiving a new box adds tags, and the website goes up at the next sync. A bin audit that finds a missing piece lowers it too.',
      table: { head: ['You do this in NovaScan', 'Website after the next sync'], rows: [
        ['Upload a live\'s sales sheet', 'Goes down by the pieces sold'],
        ['Pick a sold piece', 'No change (it was already counted as owed)'],
        ['Damage out a piece', 'Goes down by 1'],
        ['Add 4 more pieces', 'Goes up by 4'],
        ['Cancel an open order', 'Goes back up by its pieces'],
        ['Untick Sell online', 'Goes to 0'],
      ] },
      queen: "Your job is to keep NovaScan right: scan what you sell, damage out what's broken, tag what comes in. Do that, and the website takes care of itself." },
    { kind: 'scenario', title: 'Two buyers, one purse', situation: 'You have 1 Red tote left. At 7:10 PM a live buyer types "sold 3318". At 7:12 PM a website buyer is looking at the same Red tote online. Your live sales sheet gets uploaded at 9:30 PM.',
      options: [
        { text: 'Upload the sales sheet right after the live, or turn off Sell online for live pieces during the live', best: true, feedback: 'Right. The website only learns about live sales when they reach NovaScan. Uploading quickly, or switching hot pieces off for the live, closes that gap.' },
        { text: 'Do nothing, the sync will sort it out', feedback: 'The sync can only count what NovaScan knows. Until the sales sheet is in, NovaScan thinks the tote is still free, so the website does too.' },
        { text: 'Delete the tote from GoDaddy', feedback: 'Then the sync and the website disagree, and you have to fix it by hand. Untick Sell online instead.' },
      ] },
    { kind: 'quiz', q: 'Where should you change a piece\'s stock?', options: ['In the GoDaddy dashboard', 'In NovaScan, by scanning, adding pieces or damaging out', 'In both places'], answer: 1, why: 'NovaScan is the boss of stock. Any number typed into GoDaddy for a synced piece gets set back to NovaScan\'s count at the next sync.' },

    // ---------- Module 4 ----------
    { chapter: 'Module 4 · Website orders', kind: 'learn', title: 'Where website orders show up', text: 'Each website order becomes a NovaScan order with its own DD- box label code, marked Website #1042 (the GoDaddy order number) so you can match it to the email GoDaddy sends you. The buyer is added to Customers with her email and shipping address, or matched to her existing card if her email is already there. Each piece is a line with its Live #, so the pick list knows which bin to send you to. From here on it\'s a normal order: pick it, pack it, print the box label, ship it and paste the tracking.',
      visual: { type: 'flow', caption: 'A website order, from click to doorstep.', steps: [
        { label: 'Buyer pays on the website', note: 'GoDaddy takes the money' },
        { label: 'NovaScan brings it in', note: 'Within 5 minutes' },
        { label: 'Pick and pack', note: 'Same screens as live orders' },
        { label: 'Ship and track', note: 'Pirate Ship as usual' },
      ] },
      example: 'Andrea orders two scrunchie sets at 2:47 PM. By 2:50 PM, Orders shows DD-K7QM3T · Website #1042 · Andrea Lewis, 2 pieces of #5190, and Pick and pack sends you to BIN-012.' },
    { kind: 'howto', title: 'Ship a website order', steps: [
        { title: 'Open Pick and pack', detail: 'Website orders sit with your live orders. You can pick them on their own or in the same run.' },
        { title: 'Pick each piece', detail: 'Scan the tag, then scan the box label, exactly like a live order.' },
        { title: 'Pack and ship', detail: 'Download for Pirate Ship, buy the label, paste the tracking, tap Shipped.' },
        { title: 'Mark it done in GoDaddy too', detail: 'For now, also mark the order fulfilled in the GoDaddy dashboard so the buyer gets GoDaddy\'s shipping email. A later update can do this for you.' },
      ],
      tip: 'Website buyers paid already, through GoDaddy. You don\'t send them a Square invoice.' },
    { kind: 'learn', title: 'Reading the Online shop page', text: 'Settings → Online shop shows how the sync is doing. A green dot means it\'s on. Last checked tells you when it last finished. Last run counts the new website orders, new listings and stock updates. If something went wrong, a red line says what. You can also tap Sync now to run it right away instead of waiting for the next 5-minute turn, handy right after you switch on a batch of pieces.',
      screen: { title: 'Online shop · dynamicdazzle.com', rows: ['● Sync is on · Last checked 2 min ago', 'Last run: 1 new website order, 3 new listings, 4 stock updates.'], buttons: ['Sync now'] } },
    { kind: 'learn', title: 'Messages you might see', text: 'Most messages fix themselves or need one small change in NovaScan.',
      table: { head: ['Message', 'What it means', 'What to do'], rows: [
        ['Add a price first', 'The variation has no price', 'Type a price on the item page'],
        ['Going on your website at the next sync', 'Waiting for the next turn', 'Nothing, or tap Sync now'],
        ['Ready. It goes on once the sync is turned on', 'The sync is still off', 'Ask Logan to turn it on'],
        ['✗ an error from GoDaddy', 'GoDaddy said no to something', 'Tell Logan; the rest keeps syncing'],
        ['N waiting for a price', 'Switched on, but no price yet', 'Add prices on those items'],
      ] },
      queen: "If you see a red message, don't panic and don't start changing things in GoDaddy. Take a screenshot and send it. Everything else keeps working while it gets fixed." },
    { kind: 'quiz', q: 'A website buyer\'s order shows up in NovaScan. How do you ship it?', options: ['From the GoDaddy dashboard only', 'Pick, pack and ship it in NovaScan like any live order, then mark it fulfilled in GoDaddy', 'Send her a Square invoice first'], answer: 1, why: 'Website orders use the same pick, pack and ship screens. She already paid through GoDaddy, so no invoice.' },

    // ---------- Module 5 ----------
    { chapter: 'Module 5 · Make the website work for you', kind: 'howto', title: 'A weekly website routine', text: 'Ten minutes a week keeps the website fresh without stealing anything from your lives.',
      steps: [
        { title: 'Day after a live: switch on the leftovers', detail: 'Open Get ready for live for the live you just did, look at what didn\'t sell, and switch on the ones with good photos.' },
        { title: 'Before a live: hold back the surprises', detail: 'Untick anything you plan to reveal on camera. Tick it again after.' },
        { title: 'Once a week: check Online shop', detail: 'Make sure the dot is green and there are no red messages or pieces waiting for a price.' },
        { title: 'Once a week: look at the website like a buyer', detail: 'Browse dynamicdazzle.com/shop on your phone. Fix any photo or title that looks off in NovaScan.' },
      ] },
    { kind: 'learn', title: 'Good photos sell online', text: 'On a live, you hold the piece up, turn it and talk about it. On the website, the photo does all of that alone. Use the first photo on the item for the best, clearest shot: good light, plain background, the whole piece in frame. If a variation has its own photo, that\'s the one buyers see for that color. A buyer who can\'t see the clasp or the size won\'t buy, so if your best seller has a poor photo, retake it before you switch it on.',
      visual: { type: 'compare', style: 'plain', caption: 'What makes a website photo work.', left: { title: 'Sells', items: ['Daylight or a ring light', 'Plain background', 'Whole piece in frame', 'One extra shot for size'] }, right: { title: 'Struggles', items: ['Dark basement light', 'Busy table behind it', 'Cut-off handle or strap', 'Blurry phone shake'] } } },
    { kind: 'recap', title: 'Key takeaways', points: [
      'Every 5 minutes: website orders come into NovaScan first, then website stock is set to match.',
      'Only variations you switch to Sell online go on dynamicdazzle.com. Free items never do.',
      'The website shows free to sell: tags on the shelf minus pieces owed on open orders.',
      'Change stock in NovaScan, never in GoDaddy. NovaScan is the boss.',
      'Upload live sales sheets quickly, or hold hot pieces back during a live.',
      'Website orders are picked, packed and shipped like live orders. They\'re already paid.',
      'Settings → Online shop shows the sync\'s health and has a Sync now button.',
    ] },
    { kind: 'reflect', title: 'Your website plan', prompt: 'Which pieces will you put online first, and which stay live-only? Write it so a helper could follow it.', placeholder: 'Online: … Live-only: …', example: 'Online: restocked scrunchies, everyday crossbodies and the leftovers from each live. Live-only: new drops until they\'ve been on camera, $2 Tuesday pieces and free items.' },
    { kind: 'checklist', title: 'Try it this week', prompt: 'Tick these off as you go.', items: [
      'Switch on three pieces with great photos',
      'Find them on dynamicdazzle.com/shop',
      'Open Settings → Online shop and read the last run',
      'Untick one piece before your next live, then tick it again after',
      'Pick and ship your first website order',
    ] },
  ],
}

export default lesson
