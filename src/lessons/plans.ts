import type { Lesson } from './types'

const lesson: Lesson = {
  id: 'plans', title: 'Choose the plan that fits your shop', track: 'Start here', icon: 'sparkle',
  why: 'Know exactly what each plan gives you, what it costs monthly, every 3 months or yearly, and how to move up only when your shop is ready.',
  outcomes: [
    'Name the five plans and the one thing each plan adds, and know who Enterprise is for',
    'Match a plan to how a seller works today: just going live, just the bot, stock, the full toolkit or business school',
    'Work out what you pay and save on monthly, every 3 months and yearly billing',
    'Open the Plans page, compare plans side by side and start a free trial',
    'Know what the "Comes with" card means when a tool isn\'t on your plan yet',
    'Explain team spots, app lessons and business courses on each plan',
  ],
  route: { to: '/plans', label: 'Open Plans' },
  queen: {
    welcome: "I want you to pay for what helps you sell, and not a penny more. Some of you only need to go live. Some of you need the bot tonight and the stock system next month. This lesson walks you through every plan so you can choose with a clear head and a happy budget.",
    signoff: "Start where you are. Use what you pay for, all the way. When your plan starts to feel too small for your shop, that's a good sign, and moving up is one tap away. I'm proud of you for running this like the business it is.",
  },
  covers: ['src/pages/Plans.tsx', 'src/components/PlanGate.tsx', 'src/components/EnterpriseRequest.tsx', 'src/components/WallDropsOffer.tsx', 'supabase/057_wall_drops.sql', 'supabase/054_live_codes.sql', 'supabase/055_enterprise_sizes.sql', 'src/components/AcademyLocked.tsx', 'src/lib/plan.ts', 'supabase/029_novascan_plans.sql', 'supabase/031_plan_locks.sql', 'src/components/OrientationSignup.tsx', 'src/lib/orientation.ts', 'supabase/033_orientation_code.sql', 'src/lib/appStore.ts', 'supabase/041_apple_subscriptions.sql', 'supabase/functions/revenuecat-webhook/index.ts', 'supabase/functions/stan-membership/index.ts', 'supabase/042_stan_memberships.sql'], updated: '2026-12-30',
  slides: [
    // ---------- Module 1 ----------
    { chapter: 'Module 1 · Five plans, one ladder', kind: 'learn', title: 'A ladder, not a maze', nova: 'Let\'s find the step that fits you today.',
      text: 'There are five plans, and they stack like the steps of a ladder. Each step keeps everything from the step below it and adds one new thing. That makes the choice simple: find the tool you need most, and the plan that first includes it is your plan. And because every plan is a flat monthly price, there is never a percentage of your sales taken out, no matter how big your lives get. Here, a $2,000 live costs you the same as a $200 live.',
      term: { word: 'Plan', meaning: 'The set of tools your shop pays for. Your plan belongs to the shop, so your team members use the tools on the owner\'s plan. You can change it any time, and nothing you\'ve saved is ever lost when you do.' },
      visual: { type: 'flow', caption: 'Each plan keeps everything below it and adds one thing.', steps: [
        { label: 'Basic (free)', note: 'Go live on the shared Page' },
        { label: 'Bot Only', note: '+ the comment bot and its report' },
        { label: 'Gem', note: '+ the inventory system' },
        { label: 'Crown', note: '+ the full app toolkit' },
        { label: 'Empire', note: '+ business school' },
      ] } },
    { kind: 'learn', title: 'The monthly prices', text: 'Here is what each plan costs when you pay month to month. Notice the steps: after Bot Only, each plan is just $5 more than the one before it. It means moving up is never a big jump, so you can grow your tools at the same pace you grow your shop.',
      visual: { type: 'bars', prefix: '$', caption: 'Monthly price of each plan. Basic is free forever.', bars: [
        { label: 'Basic', value: 0, note: 'Free' },
        { label: 'Bot Only', value: 14.99 },
        { label: 'Gem', value: 19.99 },
        { label: 'Crown', value: 24.99 },
        { label: 'Empire', value: 29.99, hl: true, note: 'Everything' },
      ] },
      tip: 'Prices shown in the app are always the current ones. If this lesson and the Plans page ever disagree, the Plans page wins.' },
    { kind: 'quiz', q: 'You\'re on Gem and move up to Crown. What happens to your stock and bins?', options: ['They\'re deleted and you start over', 'Everything stays; you just get more tools', 'They move to a new shop'], answer: 1, why: 'Each plan keeps everything below it. Your saved stock, bins and customers always stay.' },

    // ---------- Module 2 ----------
    { chapter: 'Module 2 · What each plan gives you', kind: 'learn', title: 'Basic: go live, free', text: 'Basic is free forever. It gives you a seller profile, the shared live calendar where you book your time slots, the On Air screen for going live on the shared Page, and giveaways on your lives. You also get all of Orientation: every app lesson, the live classes on Mondays and Wednesdays and 1:1 coaching booking. Basic is perfect if you\'re brand new, testing the waters, or you already keep track of your stock and orders your own way and just want a stage to sell on.',
      points: ['Seller profile with show and hide', 'Book slots on the one shared live calendar', 'On Air and giveaways', 'Reports on your Shared Page lives', 'All of Orientation: every app lesson, live classes and coaching', 'The Recommended gear guide for scanners, printers and labels'] },
    { kind: 'learn', title: 'Bot Only: let the bot take the orders', text: 'Bot Only adds the comment bot for $14.99 a month. During your live, the bot reads the comments, catches claims like "sold 4821" or "DD 4821", and lists each buyer with what she claimed. When the live ends you download the sales report and use it however you like, and Reports adds Bot claims by live and Top bot buyers. Bot Only does not include the stock system, so the bot treats every Live # as one piece: the first comment wins it and anyone after lines up as a backup, the same 1st, 2nd and 3rd you know from a sales sheet. Making orders, Pick and pack and REGISTER sign-ups come with Crown. It\'s for the seller who has her own spreadsheet or another app for stock and just wants to stop writing claims down by hand.',
      example: 'Keisha sells about 40 pieces a live and keeps her stock in a notebook. She doesn\'t need bins yet. Bot Only saves her an hour of scrolling back through comments after every live.' },
    { kind: 'learn', title: 'Gem: your whole inventory', text: 'Gem adds the inventory system for $19.99 a month, just $5 more than the bot alone. You get Stock with Live Numbers, variations and photos, free items on Live # 100, tag and sale-tag printing, scanning with a phone camera or a scanner, warehouse bins with bin labels, put-away and bin audits, plus the stock reports. Gem also gives you 1 team member. This is the plan for a seller who\'s tired of digging through totes looking for "that green purse."' },
    { kind: 'learn', title: 'Crown: the full toolkit', text: 'Crown adds everything else in the app for $24.99 a month. That\'s Get ready for live with its seven steps and theme ideas, the live banner and room rules, orders with pick and pack, box labels and the wrong-box stop, shipping and tracking, the customer list with details, and the sales and money reports. Crown gives you 2 team members. If you go live often and pack a lot of boxes, Crown is where the app starts saving you real hours every week.',
      queen: "Count your hours, not just your dollars. If a tool saves you two hours of packing a week, that's eight hours a month back with your family or your next live. That's worth far more than $5." },
    { kind: 'learn', title: 'Empire: everything, plus business school', text: 'Empire gives you everything in Crown plus the Queen\'s business courses for $29.99 a month. These are her tips and tricks: what worked for her and what didn\'t, from getting organized to pricing and marketing, along with courses on making it official, taxes, branding, social media, AI and building a team. Each has a workbook and a certificate you can share. Empire also gives you 5 team members. Empire is for the seller who\'s ready to run her shop like a company.',
      table: { head: ['Plan', 'Adds', 'Team members', 'Monthly'], rows: [
        ['Basic', 'Go live on the shared Page', '0', 'Free'],
        ['Bot Only', 'Comment bot and its report', '0', '$14.99'],
        ['Gem', 'Inventory system', '1', '$19.99'],
        ['Crown', 'Live prep, orders, pick and pack, customers, sales reports', '2', '$24.99'],
        ['Empire', 'The Queen\'s business courses and certificates', '5', '$29.99'],
      ] } },
    { kind: 'learn', title: 'Enterprise: share your own Page', text: 'One more card, Enterprise, is for a seller whose Facebook Page other sellers go live on. It adds Facebook Live Codes to everything in Empire. The price goes by how many sellers are on your Page: $99.99 a month for up to 5, $249.99 for up to 15, $499.99 for up to 40. Tap Contact sales to start. Joining with someone\'s code works on every plan.' },
    { kind: 'learn', title: 'Wall drops: a small add-on', text: 'Wall drops lets you sell from regular posts on your Facebook Page, with no live. It\'s an add-on, so it sits on top of your plan: $9.99 a month with Gem or higher. It needs two things those plans include: the comment bot, to read the claims, and Stock, to pick the pieces from. Bot Only has the bot but no Stock, so it can\'t add wall drops. Founder shops already have it. On the Plans page, tap Ask to add it and our team turns it on with you.' },
    { kind: 'scenario', title: 'Which plan for Renee?', situation: 'Renee has been going live twice a week for a year. She tags every piece, keeps her stock in bins in the garage, packs 30 boxes after each live and her niece helps her pack. She isn\'t interested in courses right now.',
      options: [
        { text: 'Crown', best: true, feedback: 'Yes. She needs the stock system and bins (Gem), plus pick and pack and shipping for all those boxes, and 2 team spots covers her niece. Courses can wait until she wants Empire.' },
        { text: 'Bot Only', feedback: 'The bot helps, but she\'d still pack 30 boxes with no pick list and no bins in the app. She\'d outgrow it on her first live.' },
        { text: 'Empire', feedback: 'It would work, but she said she doesn\'t want courses yet. Crown has every tool she uses for $5 less a month.' },
      ] },
    { kind: 'quiz', q: 'Which is the first plan that includes pick and pack?', options: ['Bot Only', 'Gem', 'Crown'], answer: 2, why: 'Gem adds stock, tags, scanning and bins. Pick and pack, box labels and shipping come with Crown.' },

    // ---------- Module 3 ----------
    { chapter: 'Module 3 · Monthly, every 3 months or yearly', kind: 'learn', title: 'Three ways to pay', text: 'Every paid plan can be paid monthly or yearly, and in the iPhone app also every 3 months. Monthly is the most flexible: you pay each month and can change any time. Every 3 months, on iPhone, saves you 10 percent. Yearly saves you 20 percent. These are the only discounts, and they\'re the same for everyone, whether you joined on day one or next year.',
      table: { head: ['Plan', 'Monthly', 'Every 3 months', 'Yearly'], rows: [
        ['Bot Only', '$14.99', '$40.47 (about $13.49 a month)', '$143.90 (about $11.99 a month)'],
        ['Gem', '$19.99', '$53.97 (about $17.99 a month)', '$191.90 (about $15.99 a month)'],
        ['Crown', '$24.99', '$67.47 (about $22.49 a month)', '$239.90 (about $19.99 a month)'],
        ['Empire', '$29.99', '$80.97 (about $26.99 a month)', '$287.90 (about $23.99 a month)'],
      ] },
      term: { word: 'Billing period', meaning: 'How often you\'re charged: every month, every 3 months, or once a year. The tools are the same; only the timing and the discount change.' } },
    { kind: 'howto', title: 'Work out your yearly savings', text: 'Here\'s the math, so you can check any plan yourself.',
      steps: [
        { title: 'Find the monthly price for one year', detail: 'Multiply the monthly price by 12.', example: 'Crown: $24.99 × 12 = $299.88 a year if you pay monthly.' },
        { title: 'Find the yearly price', detail: 'Read it off the Plans page with Yearly switched on.', example: 'Crown yearly: $239.90.' },
        { title: 'Subtract', detail: 'Monthly-for-a-year minus yearly is what you keep.', example: '$299.88 − $239.90 = $59.98 saved, which is 20 percent.' },
        { title: 'Decide', detail: 'If you\'re sure you\'ll use the plan all year, yearly wins. If you might change plans soon, start monthly.' },
      ],
      tip: 'Set a reminder for one week before your yearly renewal. That\'s your moment to check you\'re still on the right plan.' },
    { kind: 'number', title: 'Your turn', q: 'Empire costs $29.99 a month or $287.90 a year. How much do you save in a year by paying yearly? (Round to the nearest dollar.)', answer: 72, tolerance: 1, prefix: '$', hint: 'Multiply $29.99 by 12, then subtract $287.90.', why: '$29.99 × 12 = $359.88. $359.88 − $287.90 = $71.98, about $72 saved. That\'s 20 percent.' },
    { kind: 'learn', title: 'Free trial and onboarding', text: 'Two more things to know before you choose. In the NovaScan iPhone app, every paid plan starts with a 7-day free trial, so you can run a real live with the bot before you pay a penny. On the website, plans start the day you pay. There\'s no special first-time price: the plan price you see is the price you keep, and the only way to pay less is to pay every 3 months or yearly. And there\'s orientation: 2 hours with a real person who sets up your shop with you and walks through your first live. It\'s optional, but it\'s the single best head start you can give yourself. It costs a one-time $99, which is waived when you pay yearly for Crown or Empire. Dynamic Dazzle sellers get a private code from the team that makes it free. To sign up, scroll to Good to know on the Plans page and tap Sign up for orientation, fill in your name, email and the best time to reach you, add your code if you have one, and tap Sign up. The team reaches out to set your time.',
      visual: { type: 'stats', stats: [
        { value: '7 days', label: 'Free trial on any paid plan' },
        { value: '20% off', label: 'When you pay yearly, on any paid plan' },
        { value: '$0', label: 'Cut of your sales, on every plan' },
      ] },
      queen: "Don't skip the trial. Book a live during those seven days and use every tool on the plan. By day seven you'll know for sure, and that's how I want you to spend money: on purpose." },

    // ---------- Module 4 ----------
    { chapter: 'Module 4 · Using the Plans page', kind: 'howto', title: 'Open Plans and compare', text: 'The Plans page shows every plan side by side in big, easy cards.',
      steps: [
        { title: 'Open Plans', detail: 'Open Settings and tap My plan, or open the menu and tap Plans and prices. Your current plan shows at the top.', screen: { title: 'Settings', rows: ['Shop name', 'Team members', 'My plan · Gem · see plans and prices'], buttons: ['My plan'], highlight: 'My plan' } },
        { title: 'Choose how you\'d pay', detail: 'Tap Monthly or Yearly at the top (the iPhone app also has Every 3 months). Every price on the page changes to match, with what it works out to per month.', example: 'She taps Yearly and Crown shows $239.90 a year, about $19.99 a month.' },
        { title: 'Read the cards', detail: 'Each card says who the plan is for, its price and what it adds. "Everything in Gem, plus" means you keep all of Gem. Your plan has a green Your plan badge.' },
        { title: 'Check the side-by-side table', detail: 'Scroll down to Everything side by side to see every tool and which plans include it, plus team spots.' },
        { title: 'Start your plan', detail: 'On iPhone, tap Start 7-day free trial on the plan you want and confirm with Apple. On the website, tap Choose, then Go to checkout, and pay with the email you sign in with.', screen: { title: 'Crown', rows: ['$24.99 a month', 'Everything in Gem, plus', 'Orders, pick and pack, box labels'], buttons: ['Start 7-day free trial'], highlight: 'Start 7-day free trial' } },
      ] },
    { kind: 'learn', title: 'Paying on your iPhone or on the website', text: 'You can pay for a plan two ways, and both turn on the same tools. In the NovaScan iPhone app, tapping Start 7-day free trial opens Apple\'s own payment screen. You confirm with Face ID or your Apple password, and the charge goes on your Apple ID like any other app subscription. Under the plan cards you\'ll see Restore purchases, which brings your plan back on a new phone, and Manage or cancel my subscription, which opens Apple\'s subscription page. To cancel an Apple subscription, do it there, at least 24 hours before it renews. On the website, tap Choose on the plan you want, then Go to checkout. That opens the Queen\'s Stan checkout page, where you pay monthly or yearly by card. Use the same email you sign in to NovaScan with, because that\'s how your plan finds your shop. Either way, your new tools switch on by themselves within a few minutes, on your phone and on the website. To cancel a website plan, message Dynamic Dazzle Bargain Basement on Facebook and the team cancels it; your plan stays on until the end of the time you paid for. Pick one way and stick with it, so you never pay twice for the same month.',
      example: 'Message: "Hi! Crown, monthly please. My sign-in email is renee.shop@email.com."' },
    { kind: 'tap', title: 'Practice', prompt: 'You want to see Gem\'s price if you pay once a year. Tap the right button…', screen: { title: 'Plans', rows: ['Pick the plan that fits your shop', 'Gem · $19.99 a month'], buttons: ['Monthly', 'Every 3 months', 'Yearly', 'Start 7-day free trial'] }, answer: 'Yearly', hint: 'The switch at the top changes every price on the page.' },
    { kind: 'learn', title: 'The "Comes with" card', text: 'If you open a tool that isn\'t on your plan, you won\'t get an error or a blank page. You\'ll see a friendly card that names the tool, says which plan it comes with and what that costs, and tells you which plan you\'re on now. Tap See plans to compare, or Back to Home. Nothing you\'ve saved is ever deleted when a tool is locked; if you move down a plan and later move back up, everything is right where you left it. The lock isn\'t only on the screen, either: the shop\'s database checks your plan too, so a saved link or an old browser tab can\'t open a tool that isn\'t on your plan, for you or for anyone else.',
      screen: { title: 'Comes with Crown', rows: ['Live prep, orders, pick and pack, customers and money', 'This comes with the Crown plan ($24.99 a month). You\'re on Gem right now.'], buttons: ['See plans', 'Back to Home'] },
      tip: 'Team members see a different card: it asks them to check with the shop owner, because only the owner picks the plan.' },
    { kind: 'order', title: 'Put it in order', prompt: 'Tap the steps to move up a plan, in order.', steps: ['Open Settings and tap My plan', 'Pick Monthly or Yearly', 'Compare the cards and the side-by-side table', 'Tap Start 7-day free trial (iPhone) or Choose (website)', 'Reopen the app to see your new tools'] },

    // ---------- Module 5 ----------
    { chapter: 'Module 5 · Team, lessons and courses', kind: 'learn', title: 'Team spots on each plan', text: 'Your plan sets how many team members you can invite in Settings, Team members. Basic and Bot Only have none, Gem has 1, Crown 2 and Empire 5. The owner never counts as a spot. Team members use the tools on your plan, so if you\'re on Crown, your helper can pick and pack too. If you move down to a plan with fewer spots, the helpers you already have stay, but you can\'t invite new ones until a spot opens.',
      visual: { type: 'bars', caption: 'Team members you can invite on each plan.', bars: [
        { label: 'Basic', value: 0 }, { label: 'Bot Only', value: 0 }, { label: 'Gem', value: 1 }, { label: 'Crown', value: 2 }, { label: 'Empire', value: 5, hl: true },
      ] } },
    { kind: 'learn', title: 'App lessons and business courses', text: 'Dazzle University has two parts, and they work differently on each plan. The app lessons, like this one, teach you how to use each tool. All of Orientation is open on every plan, Basic included: every app lesson, the live classes on Mondays and Wednesdays, 1:1 coaching booking, the Resource desk and your Orientation certificates. Only the business courses come with Empire. Those are the Queen\'s tips and tricks: what worked for her and what didn\'t, from organizing to pricing and marketing.',
      visual: { type: 'compare', style: 'plain', caption: 'How the University opens up by plan.', left: { title: 'Every plan', items: ['Every app lesson', 'Live classes and 1:1 coaching', 'Resource desk', 'Orientation certificates'] }, right: { title: 'Empire', items: ['The Queen\'s business courses', 'Her tips on organizing, pricing, marketing', 'Course and school certificates'] } },
      term: { word: 'App lesson vs business course', meaning: 'An app lesson teaches a tool in this app, like bin audits or the bot. A business course teaches how to run and grow your business, like taxes, branding or hiring. App lessons are open on every plan; business courses come with Empire.' } },
    { kind: 'quiz', q: 'Tasha is on the free Basic plan. Which can she take?', options: ['The pick and pack app lesson and the Monday orientation class', 'The Queen\'s pricing business course', 'Nothing until she pays'], answer: 0, why: 'All of Orientation is open on every plan, so she can learn any tool before she buys it. The Queen\'s business courses come with Empire.' },
    { kind: 'reflect', title: 'Your plan, your reasons', prompt: 'Which plan fits your shop today, and what would make you move up a step?', placeholder: 'Today I need… I\'ll move up when…', example: 'Today I need the bot and my bins, so Gem. I\'ll move up to Crown when I\'m packing more than 20 boxes a live.' },
    { kind: 'recap', title: 'Key takeaways', points: [
      'Five plans stack like a ladder: Basic, Bot Only, Gem, Crown, Empire. Each keeps everything below it.',
      'Basic is free. Bot Only $14.99, Gem $19.99, Crown $24.99, Empire $29.99 a month. No cut of your sales, ever. Wall drops adds $9.99 a month on Gem or higher.',
      'Yearly saves 20 percent. On iPhone, every 3 months saves 10 percent.',
      'On iPhone, every paid plan starts with a 7-day free trial. There\'s no first-time discount: the price you see is the price you keep.',
      'Open Plans from Settings, My plan, or the menu. The switch at the top changes every price.',
      'A locked tool shows a "Comes with" card, never an error. Nothing saved is ever lost.',
      'Every plan has Reports. You see the reports for the tools on your plan.',
      'Team spots: Gem 1, Crown 2, Empire 5. Orientation is open on every plan; the Queen\'s business courses come with Empire.',
    ] },
    { kind: 'checklist', title: 'Choose with confidence', prompt: 'Tick these off as you go.', items: [
      'Write down the three tools you use most on a live night',
      'Find the first plan that includes all three',
      'On iPhone, start the 7-day free trial and book a live inside those seven days',
      'Decide monthly or yearly by day seven',
      'Set a reminder a week before your renewal to check you\'re still on the right plan',
    ] },
  ],
}

export default lesson
