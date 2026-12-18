// DRAFT legal text. Have a lawyer review before launch.
export const LEGAL_UPDATED = 'December 18, 2026'
export const COMPANY = 'LaVerne Quarles, doing business as Dynamic Dazzle Bargain Basement'
/** Contact for the Terms, Privacy Policy and ownership questions (the owner's email). */
export const CONTACT = 'LaVerne_q@hotmail.com'
/** Where class sign-ups and coaching requests go today. Separate from the legal contact. */
export const TEAM_CONTACT = 'info@inkandembersociety.com'
/** Who owns the brand, Nova, the App and its content. */
export const IP_OWNER = 'LaVerne Quarles, owner of Dynamic Dazzle Bargain Basement'
export const COPYRIGHT_LINE = `© ${new Date().getFullYear()} LaVerne Quarles, Dynamic Dazzle Bargain Basement. All rights reserved.`
export const TRADEMARK_LINE = 'Dynamic Dazzle™, Dazzle Warehouse™, Dazzle University™, Time with the Queen™, Nova™ and the DD crown logo are trademarks of LaVerne Quarles.'

/** Each Terms page opens with a plain-language summary; the full text below it is what counts. */
export type LegalDoc = { title: string; summary: { b: string; t: string }[]; intro: string; sections: { h: string; p: string[] }[] }

/**
 * How AI is used, in plain words. Shown first on the Terms, the Privacy Policy, the sign-up screen and
 * the "We updated our Terms" screen. Keep it true to what the App does today: Ask Nova runs on the
 * device from pre-written answers, read-aloud uses the device's own voice, and the App itself makes
 * no calls to any AI service. AI (Anthropic's Claude) is used by the people who build and run the App.
 */
export const AI_SUMMARY: { b: string; t: string }[] = [
  { b: 'This app is built with AI.', t: 'The people who run the App use Claude, an AI assistant made by Anthropic, to write, review, fix and update the App\'s code, screens, lessons and database. A person on our team decides on and approves every change before it goes live.' },
  { b: 'AI may see your data when we work on the App.', t: 'When we use Claude to find a problem, fix it, check a database update or improve a feature, it may read records stored in the App. That can include seller account details and the customer names, addresses, emails, phone numbers and orders that sellers enter. We give it only what the job needs.' },
  { b: 'Who gets it.', t: 'Only Anthropic, the company that makes Claude, as the tool we use. It handles that data under its own terms and privacy policy. Your data is not shared with other sellers, not sold, and not used for ads.' },
  { b: 'What the App does not do.', t: 'The App itself does not send your data to any AI service. Ask Nova and Nova\'s daily tips run on your own phone or computer from answers we wrote ahead of time, and read-aloud uses your device\'s own voice. AI never decides on its own to suspend, charge or remove anyone.' },
  { b: 'Your choices.', t: 'Switch on "Keep my data out of AI reviews" in My profile and we will leave your records out when we use AI, and ask you first if a fix truly needs them. You can say "I don\'t agree" and leave, or delete your account yourself in My profile at any time. Questions go to ' + CONTACT + '.' },
]

/**
 * Keep our materials in the App, in plain words. Shown on the Terms, the sign-up screen and the
 * "We updated our Terms" screen. Nova is named first because Logan asked for her especially.
 * Sellers may still use what the App makes FOR them (their own posters, overlays, banners, tags,
 * certificates shared to Facebook): those are meant to be shown.
 */
export const CONTENT_SUMMARY: { b: string; t: string }[] = [
  { b: 'Nova is ours. Please don\'t copy her.', t: 'Nova, our handbag mascot, belongs to LaVerne Quarles. Her name, look, drawings, poses, dances, voice and personality may not be copied, redrawn, traced, posted, printed, sold or used for anything outside the App, including on merch, logos, stickers or another app or course.' },
  { b: 'Our materials stay in the App.', t: 'The lessons and courses, the Queen\'s notes, tips, classes and coaching materials, the templates, checklists, guides, poster and overlay designs, theme ideas, screen designs and art are private materials made for members. You may not republish, share, post, record, screenshot to share, sell, give away or hand them to others, or use them to build or teach something similar.' },
  { b: 'What you can share.', t: 'The things the App makes for your own business are yours to use: your posters, stream banners and overlays on your own lives, your tags and labels, and your certificates shared to your own Facebook. Your stock, photos and customer lists stay yours.' },
  { b: 'Breaking this has consequences.', t: 'We may suspend or remove your account without a refund, ask you to take the copies down, and take legal steps to protect LaVerne\'s work.' },
]

export const TERMS: LegalDoc = {
  title: 'Terms of Use',
  summary: [
    { b: 'You agree before you use the App.', t: 'Read these Terms and the Privacy Policy. If you don\'t agree, choose "I don\'t agree" and you can leave or delete your account. Nobody has to use the App.' },
    ...AI_SUMMARY,
    ...CONTENT_SUMMARY,
    { b: 'Your shop is private.', t: 'Your stock, customers and orders are seen only by you and the team you add. Only your calendar name is shown to everyone.' },
    { b: 'You run your own sales and giveaways.', t: 'You are the seller. You handle your buyers, payments, shipping and prizes, and you follow Facebook\'s rules and the law.' },
  ],
  intro: `These Terms are an agreement between you and ${COMPANY} ("we", "us"), which runs NovaScan, formerly called Dazzle Warehouse (the "App"). By creating an account or using the App you agree to these Terms and to our Privacy Policy, including section 9 about how we use artificial intelligence (AI). The short version above is there to help you; the full text below is what counts. If you do not agree, please do not use the App: you can choose "I don't agree" and leave, or delete your account in My profile. You must be at least 18 years old.`,
  sections: [
    {
      h: '1. Accounts',
      p: [
        'You can sign up with email or Sign in with Apple. Keep your login private. You are responsible for everything done with your account.',
        'There are two kinds of accounts. A free Stream account lets you build a seller profile, book time on the shared live calendar and go live. A Seller account adds the paid features you subscribe to, such as inventory, labels, live prep, picking, shipping and reports.',
        'Give us true and current information, and update it when it changes.',
      ],
    },
    {
      h: '2. Your seller profile and what other members see',
      p: [
        'Your profile can include your name, photo, bio, email and phone number. Your display name is always shown on the shared live calendar next to the time you book, so everyone can see who has each time.',
        'Your photo, bio, email and phone are shown to other signed-in members only if you switch "Show" on for each one. You can change these switches at any time in My profile. Switching one off hides it from then on, but we cannot take back what someone already saw or wrote down.',
        'Everything else in your account, including your inventory, prices, costs, customers, orders, buyer addresses and reports, is private to you and the people you add to your shop. Other sellers cannot see it.',
      ],
    },
    {
      h: '3. The shared live calendar',
      p: [
        'Live time on the shared Facebook Page is booked in 1.5-hour slots that start on the hour or the half hour. Only one seller can hold a time. Booking is first come, first served unless a host sets other rules.',
        'Start and stop times are hard. Your live is started at your start time and ended automatically at your stop time, even mid-sentence. You get a wrap-up warning before the end. Please finish on time out of respect for the next seller.',
        'Each shared Page has seller guidelines (for the Dynamic Dazzle Bargain Basement Page, the "Vendor Live Selling Guidelines"). They are shown every time you open the live calendar, and you must agree to them before booking. We save the date and time of each agreement. The guidelines are part of these Terms. Booking live time is free.',
        'If you are more than the allowed number of minutes late (10 minutes on the Dynamic Dazzle Page), your live is canceled automatically and the slot is lost.',
        'The Page owner and hosts may cancel or move bookings, remove sellers from the calendar, and end a live early to protect the Page, its followers or other sellers. If you cannot make your time, cancel it in the App so someone else can use it.',
      ],
    },
    {
      h: '4. Going live and stream keys',
      p: [
        'For each booking you get a private stream key that only works for your time. Do not share it, and do not use it for anything other than your booked live. You never receive the Page login and must not try to get it.',
        'Your live appears on a Facebook Page that belongs to someone else. Facebook\'s own terms and community standards apply to everything you stream. The Page owner may hide, keep or delete videos of your live on their Page.',
        'You keep ownership of what you stream. You give us and the Page owner permission to show, store and share your live and its comments on the Page and in the App, so the service can work.',
      ],
    },
    {
      h: '5. How you must behave',
      p: [
        'Sell only items you have the right to sell, describe them honestly, and follow the law, including consumer, tax and shipping rules. You are the seller of record for your sales and you handle your own buyers, payments, refunds and shipping.',
        'Do not harass anyone, post hateful or adult content, sell banned or counterfeit items, spam, or misuse other members\' contact details. Contact details you see in the App are for selling together on the shared Page, not for marketing lists.',
        'Do not try to break, overload, copy or get around the App\'s security.',
      ],
    },
    {
      h: '6. Giveaways and how you use the App',
      p: [
        'You, the seller, create and run your own giveaways. You choose the prize, the rules, who can enter, how the winner is picked, and when and how the prize is delivered. The giveaway tools (the wheel, lucky numbers and on-stream overlays) only help you run what you decided. You must follow Facebook\'s promotion rules and the giveaway, sweepstakes and contest laws where you and your viewers live, and you must never charge anyone for a chance to win.',
        `${COMPANY} does not sponsor or organize any seller\'s giveaway and is not responsible if a seller does not deliver a prize, runs a giveaway unfairly, or breaks the law. The same goes for every other tool in the App: you are responsible for how you use it, and we are not responsible for a seller\'s misuse of the App.`,
        'If a buyer or giveaway winner tells us a seller cheated them, we will work with them. When asked, we will pull the records the App holds about that sale or giveaway (such as the live, the order, the giveaway result and the times they happened) to support their refund request with the seller, their payment provider or the authorities, as the law allows.',
        'If a seller misuses giveaways or cheats buyers, we may suspend or remove their account (see section 12).',
      ],
    },
    {
      h: '7. Subscriptions, free accounts and onboarding fees',
      p: [
        'Paid features are billed by subscription at the prices shown when you sign up. Subscriptions renew until you cancel. Cancelling stops the next renewal; we do not refund partial periods unless the law requires it.',
        'Sellers new to the shared Page may need to take a live orientation before booking time. An onboarding fee may apply; the amount is shown before you pay. Sellers who joined before the shared calendar launched may be offered free onboarding.',
        'If you buy inside the Apple App Store or Google Play, their payment terms also apply.',
      ],
    },
    {
      h: '8. Facebook and other services',
      p: [
        'The App connects to services we do not control, such as Facebook, Apple, Square, shipping services, our hosting provider (Supabase) and the AI tool we use to build and run it (Anthropic\'s Claude, see section 9). They can change or stop working, and their own terms apply. We are not responsible for them.',
      ],
    },
    {
      h: '9. How we use AI (artificial intelligence)',
      p: [
        'The App is built and kept up with the help of AI. The people who run the App use Claude, an AI assistant made by Anthropic, PBC, to write, review, test, fix and update the App\'s software, screen designs, lessons, help text and database setup, and to review how the system is set up and working. A person on our team decides on and approves each change before it goes live. AI can make mistakes; we check and test its work, but the App is still provided as described in section 11.',
        'AI may see App data. When we use Claude to look into a problem, fix a bug, check or run a database update, clean up records, or improve a feature, Claude may read and, when we ask it to, change records stored in the App. That can include account and profile details, shop records such as stock, prices, lives and orders, and the buyer details sellers enter, such as names, addresses, emails and phone numbers. We share only what the task needs, and we never share passwords or Facebook Page tokens with it.',
        'Anthropic receives that data only as the AI tool we use, and handles it under its own commercial terms and privacy policy. We do not sell App data, we do not give it to other sellers, and we do not use it for advertising.',
        'The App itself does not use an outside AI service today. Ask Nova and Nova\'s tips run on your own device from answers we wrote ahead of time, and lessons read aloud with your device\'s own voice. If we ever add a feature that sends your data to an AI service, we will tell you in the App first and, where the law or fairness calls for it, ask you to agree again.',
        'AI does not make decisions about you on its own. Suspending or removing an account, refunds, and any action on your money are decided by a person.',
        'Your choices: you can switch on "Keep my data out of AI reviews" in My profile. When it is on, we leave your account and shop records out when we use AI, and if a problem can only be fixed by looking at your records we will ask you first. Building and updating the App\'s code with AI is part of how the App is made, so if you are not comfortable with that, please do not use the App. You can decline these Terms and leave, or delete your account at any time (see section 12). Questions about AI: ' + CONTACT + '.',
        'Sellers: your buyers\' details are stored in the App and may be seen by AI as described here. Please let your buyers know you use the App to keep their order and shipping details.',
      ],
    },
    {
      h: '10. Who owns the App and its content',
      p: [
        `Dynamic Dazzle, Dazzle Warehouse, Dazzle University, Time with the Queen, Nova, the DD crown logo and related names, logos and characters are trademarks of ${IP_OWNER}. The App, including its software, screen designs, layouts, graphics, lessons, courses, certificates and text, is owned by ${IP_OWNER} and protected by copyright, trademark and other laws. All rights reserved.`,
        'We give you a personal, limited right to use the App for your own selling business while your account is active. You may not copy, sell, rent, rebrand or share the App, its lessons or its designs; copy its look, screens, workflows or content to build or market a similar product; take apart, reverse engineer or scrape the App, or use bots to collect its content; use our names, logos or Nova without written permission (see the Nova paragraph below); or remove our copyright or trademark notices.',
        'Your own inventory, photos, customer lists and posts stay yours. You let us store and show them only as needed to run the App for you. If you send us ideas or feedback, we may use them freely without paying you.',
        `Nova in particular. Nova, the handbag mascot and instructor, is an original character owned by ${IP_OWNER}. Her name, look, artwork, layers, poses, expressions, animations, dances, voice, catchphrases and personality are protected. You may not copy, redraw, trace, imitate, animate, print, post, sell or license Nova or a look-alike character, or use her on merchandise, logos, social media, other apps, courses or products, without written permission from the owner.`,
        'Our proprietary materials stay private. Everything we make for members is confidential and for your own use inside the App: the lessons, courses, quizzes and certificates of Dazzle University; the Queen\'s notes, tips, classes, recordings and Time with the Queen coaching materials; templates, checklists, guides, scripts, poster and overlay designs, theme ideas, label layouts, screen designs, artwork and text. When you create your account you agree not to republish, distribute, post, upload, record, screenshot or screen-record to share, print to hand out, sell, give away, translate or teach any of these materials, in whole or in part, in any place (including social media, groups, websites, other apps, courses, coaching or classes), and not to let anyone else do so through your account. This applies while you are a member and after you leave.',
        'What you may share: the App makes some things for you to show. You may use your own posters, stream banners, overlays, giveaway screens, tags, labels and receipts for your own lives and sales, and you may share your own Dazzle University certificate on your own social media. Short quotes to tell a friend about the App are fine as long as you name the App.',
        `If you break this section we may suspend or remove your account without a refund (see section 12), ask you to remove the copies, and use the law to protect the owner's rights, including asking for the copies to be taken down and for damages. To report something you believe copies your work, or ours, email ${CONTACT}.`,
      ],
    },
    {
      h: '11. No guarantees',
      p: [
        'We work hard to keep the App running, but it is provided "as is". We do not promise it will always be available or error-free, that a live will start or end exactly on time if Facebook or your internet has trouble, or that you will make any amount of sales.',
        'To the fullest extent the law allows, we are not liable for lost sales, lost profits or indirect damages, and our total liability is limited to what you paid us in the 3 months before the claim.',
      ],
    },
    {
      h: '12. Ending your account',
      p: [
        'You can stop using the App at any time. You can delete your account yourself in My profile, under "Delete my account". Deleting is immediate and permanent: for a shop owner it removes the shop and everything in it (stock, photos, lives, orders, customers and team links). If you run a shared Facebook Page in the App, email us first so we can hand the Page to someone else. You can also ask us to delete your account by email.',
        'If you break these Terms or the seller guidelines you agreed to, we may suspend or revoke your account. If your account is revoked for a violation, you will not get a refund for the month or year you have already paid for, unless the law requires one. We may also remove you from the shared live calendar.',
      ],
    },
    {
      h: '13. Changes and contact',
      p: [
        'We may update these Terms. If the change is important we will tell you in the App and ask you to agree again before you keep using it, with a plain summary of what changed and a choice to say no and leave. These Terms are governed by the laws of the Commonwealth of Pennsylvania.',
        `Questions: ${CONTACT}.`,
      ],
    },
  ],
}

export const PRIVACY: LegalDoc = {
  title: 'Privacy Policy',
  summary: [
    { b: 'We keep only what the App needs.', t: 'Your account, profile, bookings and the shop records you enter. We do not sell any of it.' },
    ...AI_SUMMARY,
    { b: 'You are in charge.', t: 'Change what others see in My profile, ask for a copy of your data, or delete your account yourself.' },
  ],
  intro: `This policy explains what ${COMPANY} collects in NovaScan, formerly called Dazzle Warehouse (the "App"), who can see it, and your choices.`,
  sections: [
    {
      h: 'What we collect',
      p: [
        'Account: your email, and your Apple ID login if you use Sign in with Apple. If you choose Apple\'s "Hide My Email", we only get a relay address.',
        'Seller profile: display name, photo, bio, email and phone, plus your Show or Hide choice for each.',
        'Live calendar: the times you book, cancel and go live, and the title of each live.',
        'Seller account data: the items, photos, locations, prices, costs, orders, customers (names, addresses, emails, phone numbers) and reports you enter.',
        'Facebook: when a host connects a Facebook Page, we store a Page access token on our server. During lives (and their replays) we read the live\'s comments, including each commenter\'s public name and Facebook ID, to record who claimed which item. The seller who ran that live keeps the commenter\'s name and Facebook ID on their customer record, so the shopper\'s later claims and orders are tied to the right person. We never receive anyone\'s Facebook password.',
        'Technical: basic logs, such as when you sign in, to keep the App secure.',
      ],
    },
    {
      h: 'Who can see what',
      p: [
        'Everyone signed in to the App: your display name next to the times you book on the shared calendar.',
        'Other signed-in members, only if you switch them on: your photo, bio, email and phone.',
        'Only you and the people you add to your shop: everything in your seller account, including your customers\' details.',
        'Hosts of the shared Page: your bookings, and the stream key for your booking so they can help if something goes wrong.',
        'Facebook viewers: whatever you show and say on your live, which is public on the Page.',
      ],
    },
    {
      h: 'How we use it',
      p: [
        'To run the App: show the calendar, start and end your lives, give you your stream key, keep your inventory and orders, and send account emails. We do not sell your personal information and we do not use your customers\' details for our own marketing.',
        'To help buyers who were cheated: if a buyer or giveaway winner reports that a seller did not deliver, we may review the records the App holds about that sale or giveaway (for example the order, the giveaway result and the times they happened) and share them with the buyer, the seller, a payment provider or the authorities, only as needed to support a refund or as the law requires.',
      ],
    },
    {
      h: 'AI and your data',
      p: [
        'We use Claude, an AI assistant made by Anthropic, PBC, to build, review, fix and update the App. When we use it to look into a problem, fix a bug, check a database update or improve a feature, it may read (and, when we ask, change) records stored in the App, including account and profile details, shop records, and the buyer names, addresses, emails, phone numbers and orders sellers enter. We give it only what the task needs and never passwords or Facebook Page tokens.',
        'Anthropic is the only AI company that receives App data, and only as the tool we use. It handles that data under its own commercial terms and privacy policy (anthropic.com/legal). We do not sell App data, share it with other sellers, or use it for ads.',
        'The App does not send your data to an AI service while you use it. Ask Nova and Nova\'s tips run on your device from pre-written answers, and read-aloud uses your device\'s own voice. AI does not make decisions about your account on its own; a person does.',
        'To keep your records out of AI reviews, switch on "Keep my data out of AI reviews" in My profile. We will leave your account and shop records out when we use AI and ask you first if a fix truly needs them. We save the date you made your choice.',
      ],
    },
    {
      h: 'Where it is kept',
      p: [
        'Data is stored with our hosting provider (Supabase) in the United States and protected by access rules so each person and shop only sees what they are allowed to. Facebook data is handled under Meta\'s Platform Terms.',
      ],
    },
    {
      h: 'Your choices',
      p: [
        'Change your profile and Show or Hide switches any time in My profile.',
        'Delete your account yourself any time in My profile, under "Delete my account". It is removed right away, together with your shop and everything in it if you own one.',
        `Ask us for a copy of your data, to correct it, or to delete it for you by emailing ${CONTACT}. We delete or anonymise your data within 30 days, except what we must keep by law, such as payment records.`,
        'Keep your records out of AI reviews with the switch in My profile (see "AI and your data").',
        'A host can disconnect the Facebook Page at any time, which deletes the stored Page token.',
        `Shoppers who commented on a live: to have your Facebook name, Facebook ID and claims removed, email ${CONTACT} with your Facebook name and the shop you bought from, or remove the app in Facebook under Settings, Apps and websites. We delete them within 30 days, except order records a seller must keep by law. Step-by-step: novascanapp.com/data-deletion.html`,
      ],
    },
    {
      h: 'Children',
      p: ['The App is for adults 18 and older. We do not knowingly collect information from children.'],
    },
    {
      h: 'Changes and contact',
      p: [`If we change this policy in an important way we will tell you in the App and ask you to agree again, with the choice to say no and leave. Questions: ${CONTACT}.`],
    },
  ],
}
