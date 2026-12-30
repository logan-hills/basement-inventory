import type { Lesson } from './types'

// One person's tool for now (supabase/058, wall_users). Listed in WALL_LESSONS, so nobody else sees it.
const lesson: Lesson = {
  id: 'walldrops', title: 'Sell between lives with wall drops', track: 'Sell', icon: 'cart',
  why: 'Your Page can sell all week, not only while you are live, and NovaScan keeps track of who claimed first.',
  outcomes: [
    'Explain what a wall drop is and when it beats a live',
    'Pick pieces, set prices and choose how the posts look',
    'Post from NovaScan, or post by hand and let NovaScan read the comments',
    'Read claims, passes and the waiting line',
    'Turn claims into orders without selling a piece twice',
    'Fix the common problems: a post that failed, a hidden name, a late claim',
  ],
  route: { to: '/wall-drops', label: 'Open Wall drops' },
  needs: 'inventory',
  queen: {
    welcome: "Not everybody can sit with us for a live. A wall drop lets a shopper scroll by on her lunch break, see something pretty, and claim it right there in the comments. Same shelf, same rules, same love. We just leave the door open a little longer.",
    signoff: "Start small. Five good pieces, clear photos, honest prices. Then watch the comments, thank your people and ship fast. A quiet Wednesday can still be a selling day.",
  },
  covers: ['src/pages/WallDrops.tsx', 'src/pages/WallDrop.tsx', 'src/lib/wall.ts', 'src/lib/wallText.ts', 'src/lib/wallBanner.ts', 'supabase/functions/wall-drops/index.ts', 'supabase/058_wall_drops.sql'],
  updated: '2026-12-30',
  slides: [
    // ---------- Module 1 ----------
    { chapter: 'Module 1 · What a wall drop is', kind: 'learn', title: 'A live without the live', nova: 'You post it. I read the comments. Day and night.',
      text: 'A wall drop is a regular post on your Facebook Page. It shows a piece, its Live # and its price, and shoppers claim it by commenting. There is no camera and no countdown, and nobody has to be there at 7 PM. The post stays up for a day, a few days or a week, and people claim whenever they see it. NovaScan reads the comments by itself, about once a minute while the drop is fresh and every few minutes after that. You can close the app, go to bed, or go live with something else. When you come back, the claims are lined up in the order they came in.',
      term: { word: 'Wall drop', meaning: 'A group of pieces posted to your Page as regular posts, which shoppers claim in the comments until a closing time you choose.' } },
    { kind: 'learn', title: 'When to use one', text: 'Lives are best for energy: new arrivals, bundles, and pieces that need to be seen moving. Wall drops are best for quiet days and simple pieces. Think of leftovers from Tuesday that still have great photos, a few matching sets, or one special piece you want everybody to see before the weekend. They also reach the shopper who works evenings and never makes it to a live.',
      visual: { type: 'compare', style: 'plain', caption: 'Two ways to sell from the same shelf.', left: { title: 'Better on a live', items: ['Big new arrivals', 'Pieces that need showing off', 'Bundles and quick deals', 'Getting to know new shoppers'] }, right: { title: 'Better on the wall', items: ['Leftovers with good photos', 'Simple pieces people already know', 'Slow days between lives', 'Shoppers who can’t watch at night'] } },
      queen: 'Don’t put your whole shelf on the wall. Give people a small, pretty choice. When everything is out at once, nothing feels special.' },
    { kind: 'quiz', q: 'Do you need to keep NovaScan open for claims to be counted on a wall drop?', options: ['Yes, on the Comment bot screen', 'No, NovaScan reads the comments by itself', 'Only at night'], answer: 1, why: 'The live comment bot needs its screen open. Wall drops don’t: the server reads the comments on its own, around the clock.' },

    // ---------- Module 2 ----------
    { chapter: 'Module 2 · Make your first drop', kind: 'howto', title: 'From shelf to Page', text: 'Open Lives, then Wall drops, and tap New wall drop. There are three short parts on one screen.',
      steps: [
        { title: 'Pick your pieces', detail: 'Search by name or Live # and tap a piece to add it. Only pieces that are on the shelf show up. Free items on Live # 100 can’t go on a wall drop.', example: 'You type hoop and tap #4821 Gold hoop earrings.' },
        { title: 'Check the price and how many', detail: 'The price starts as the piece’s shelf price, with any discount already taken off. Change it if you like. Whatever is on the post is what the buyer pays, even if you change the piece’s price later. Then set how many you are offering.', screen: { title: '1. Pick your pieces', rows: ['#4821 Gold hoop earrings · 3 on the shelf', 'Price 12.00 · How many 3'], buttons: ['New wall drop'] } },
        { title: 'Choose the look', detail: 'One post with every piece puts up to 10 in the same post, each with its own picture. One post per piece gives every piece its own post, up to 20.' },
        { title: 'Write your message to buyers', detail: 'This goes at the top, above the pieces, so people read it before they claim. Put your instructions and your seasonal greeting here. NovaScan brings back what you wrote last time, so you only change what’s new.', example: 'Happy New Year, everybody! Please read before you claim: invoices go out tonight, and shipping is Monday.' },
        { title: 'Name it and choose how long', detail: 'Give the drop a name and pick 1 day, 2 days, 3 days or 1 week.' },
        { title: 'Read the preview, then post', detail: 'Part 3 shows the exact words that will go up. Read every price and number once more. Then tap Post to the Page and say yes.' },
      ],
      tip: 'If a piece has no photo, NovaScan makes a plain picture with its name, number and price. A clear photo gives shoppers a better reason to stop scrolling.' },
    { kind: 'learn', title: 'The number on every picture', text: 'Your stock photos show only the piece. When a shopper swipes through ten pictures, they need to know which number goes with which one. So NovaScan makes a new picture for the post: your photo on top, and a banner under it with the Live #, the name, the price and how to claim. Your stock photo isn’t changed. You see the finished pictures in the preview, and if you change a price, the banner changes with it.',
      visual: { type: 'compare', style: 'beforeafter', caption: 'The same earrings, before and after.', left: { title: 'In your stock', items: ['Just the earrings'] }, right: { title: 'On the post', items: ['The earrings, not cropped', '#4821 in big gold numbers', 'Gold hoop earrings, $12.00', 'Comment SOLD 4821 or CLAIMED 4821'] } } },
    { kind: 'learn', title: 'What the post says', text: 'Your message comes first. NovaScan writes the rest the same clear way each time, so shoppers learn how it works: the pieces, their numbers and prices, how to claim, how to pass, and when claims close. The number matters most. It is how NovaScan knows which piece a comment is about, and how you find the piece in its bin later.',
      visual: { type: 'flow', caption: 'What a shopper reads, top to bottom.', steps: [
        { label: 'The drop’s name', note: 'Weekend sparkle' },
        { label: 'Your message', note: 'Your greeting and instructions' },
        { label: 'The piece', note: 'Gold hoop earrings, Live # 4821, $12.00' },
        { label: 'How to claim', note: 'Comment SOLD 4821 or CLAIMED 4821' },
        { label: 'How to pass', note: 'Comment PASS 4821' },
        { label: 'When it ends', note: 'Claims close Friday at 9:00 PM' },
      ] },
      example: '“Want it? Comment SOLD 4821 or CLAIMED 4821. First comment gets it. Changed your mind? Comment PASS 4821.”' },
    { kind: 'learn', title: 'One post per piece, or one post for all?', text: 'One post per piece is the easiest for shoppers. The whole post is about one thing, so a plain SOLD is enough, with no number needed. It also means more posts on your Page, so keep it to a handful at a time. One post with every piece is tidier and works well for a set that belongs together. There, shoppers comment SOLD and the number, or open one photo and comment SOLD right on it.',
      table: { head: ['', 'One post per piece', 'One post with every piece'], rows: [
        ['Most pieces', '20', '10'],
        ['Shopper types', 'SOLD', 'SOLD 4821'],
        ['Good for', 'Standout pieces', 'A matching set or theme'],
        ['Watch out for', 'Too many posts at once', 'Shoppers who forget the number'],
      ] },
      queen: 'Take the photo like you’re showing it to a friend who asked, “Let me see it up close.” Good light, plain background, and tell the truth about the size.' },
    { kind: 'order', title: 'Put it in order', prompt: 'Tap the steps to make a wall drop.', steps: ['Tap New wall drop', 'Pick your pieces', 'Check prices and how many', 'Choose the look and how long', 'Read the preview', 'Post to the Page'] },
    { kind: 'tap', title: 'Practice', prompt: 'You want each piece to have its own post, so shoppers can just comment SOLD. Tap the right choice.', screen: { title: '2. Set it up', rows: ['How should it look?'], buttons: ['One post with every piece', 'One post per piece', 'Cancel'] }, answer: 'One post per piece', hint: 'One piece, one post.' },

    // ---------- Module 3 ----------
    { chapter: 'Module 3 · Who puts it on the Page', kind: 'learn', title: 'NovaScan posts it, or you do', text: 'There are two ways to get a drop on the Page. With NovaScan posts it, everything goes up with one tap. There is one catch. Until Meta approves NovaScan and the Meta app is switched to Live, Facebook only shows posts made by the app to people who have a role on that app. To everybody else, the post isn’t there. So use it to test for now. With I’ll post it myself, you put the post up by hand, so every shopper can see it today, and NovaScan still reads the claims.',
      visual: { type: 'compare', style: 'plain', caption: 'Which one should you choose?', left: { title: 'NovaScan posts it', items: ['One tap and it’s up', 'Before Meta’s approval: a test only you can see', 'After approval: the everyday choice'] }, right: { title: 'I’ll post it myself', items: ['Copy the words, save the pictures and post them', 'Shoppers can see it today', 'NovaScan finds the post and reads it'] } },
      term: { word: 'App Review', meaning: 'Meta’s check of an app before it may post, read and answer for a Page in front of the public. NovaScan has to pass it once.' } },
    { kind: 'howto', title: 'Post by hand in five steps', steps: [
        { title: 'Choose I’ll post it myself', detail: 'It’s in part 2, under Who puts it on the Page. Then tap Get the words to post.' },
        { title: 'Copy the words and save the pictures', detail: 'The drop’s own page lists each post with a Copy words button and a Save pictures button. The pictures already have their numbers on them. On a phone, choose Save Images on the sheet that opens.' },
        { title: 'Post it on your Page', detail: 'On Facebook, switch to your Page, start a new post, paste the words, add the pictures you saved and post it. Make sure you are posting as the Page, not as yourself.' },
        { title: 'Leave the Live # in', detail: 'You can add your own words, but don’t take the number out. That number is how NovaScan finds the post.', example: 'You add “These are my favorite!” at the top and leave Live # 4821 where it is.' },
        { title: 'Tap Find my posts', detail: 'Back on the drop’s page, tap Find my posts. Each one turns to On the Page once NovaScan has it.', screen: { title: 'Post these on the Page', rows: ['#4821', '#3105'], buttons: ['Copy words', 'Save 2 pictures', 'Find my posts'] } },
      ],
      tip: 'Post by hand right after you make the drop, so NovaScan is looking for a fresh post.' },
    { kind: 'quiz', q: 'Meta hasn’t approved NovaScan yet, and you want shoppers to see tonight’s drop. What do you choose?', options: ['NovaScan posts it', 'I’ll post it myself', 'It can’t be done yet'], answer: 1, why: 'Posts you make by hand are seen by everybody right away. NovaScan still finds them and reads the claims.' },

    // ---------- Module 4 ----------
    { chapter: 'Module 4 · Claims, passes and the line', kind: 'learn', title: 'How a comment becomes a claim', text: 'A shopper claims with SOLD or CLAIMED and the Live #. The other words from your lives, DD and DEAL, work too, in any case. First comment gets the piece. If you offered three, the first three get one each. After that, people go on the waiting line in the order they commented. If somebody comments PASS and the number, the piece moves to the next person in line. When the Page is connected with permission to answer, NovaScan replies under the comment, so shoppers know where they stand.',
      table: { head: ['A shopper comments', 'What NovaScan does'], rows: [
        ['SOLD 4821', 'Claims #4821 for them'],
        ['Claimed 4821', 'Claims #4821 for them'],
        ['4821 claimed?', 'Nothing. They’re asking if it’s gone'],
        ['SOLD on the post for one piece', 'Claims that piece, no number needed'],
        ['SOLD 4821 x2', 'Claims two, if there are two'],
        ['PASS 4821', 'Gives it to the next person in line'],
        ['Is this real gold?', 'Nothing. It’s a question for you to answer'],
      ] } },
    { kind: 'learn', title: 'Read the drop’s page', text: 'Tap a drop to open it. At the top you see when claims close and when the comments were last checked. Check comments now reads them right away. Below that is Claims and buyers, the same screen you know from your lives, with who got what and who is waiting. Under it is the list of comments. Claims and passes shows only the ones that matter, and All shows everything, so you can answer questions. At the bottom, Posts shows each post and a link to see it on Facebook.',
      screen: { title: 'Weekend sparkle · Open', rows: ['Claims close Friday at 9:00 PM · comments checked 1 min ago', '#4821 Gold hoop earrings: Tasha, then Renee waiting'], buttons: ['Check comments now', 'Close claims'] } },
    { kind: 'learn', title: 'One shelf, so nothing sells twice', text: 'A drop can be up for days, and you may go live in the middle of it. NovaScan counts claims from both places. If your last pair of hoops was claimed on the wall this morning, tonight’s live sees none left, and the next person who claims it goes on the waiting line. It works the other way too. The website count also holds back pieces that are claimed on the wall. You can help by keeping your stock right: tag what comes in and damage out what’s broken.',
      visual: { type: 'stats', caption: 'Gold hoop earrings on a busy Thursday.', stats: [
        { value: '3', label: 'On the shelf' },
        { value: '2', label: 'Claimed on the wall' },
        { value: '1', label: 'Left for tonight’s live' },
      ] } },
    { kind: 'number', title: 'Work it out', q: 'You have 5 scarves on the shelf and nothing owed on orders. Two are claimed on a wall drop and one is claimed on last night’s live. How many are still free for somebody new?', answer: 2, hint: 'Take both kinds of claims off the shelf count.', why: '5 minus 2 minus 1 leaves 2. It doesn’t matter where a piece was claimed: it’s still one shelf.' },
    { kind: 'scenario', title: 'Two people want the last one', situation: 'You have one jade bracelet on the wall. Renee comments SOLD at 9:04. Tasha comments SOLD at 9:06, then messages you: “I really need it for my mom’s birthday, can I have it?”',
      options: [
        { text: 'Keep it with Renee, and tell Tasha she’s next in line if Renee passes', best: true, feedback: 'Yes. First comment gets it, and everybody can see the times. Tasha has a real chance, and Renee can trust your Page.' },
        { text: 'Give it to Tasha because it’s a birthday', feedback: 'It’s a kind thought, but Renee followed the rules in public. If people see claims moved around, they stop believing in first come, first served.' },
        { text: 'Delete both comments and post it again', feedback: 'Now both shoppers feel cheated, and you’ve lost the record of who was first.' },
      ] },

    // ---------- Module 5 ----------
    { chapter: 'Module 5 · Close it and pack it', kind: 'howto', title: 'From claims to boxes', steps: [
        { title: 'Let it close, or close it early', detail: 'Claims stop at the time on the post. To stop sooner, tap Close claims. The posts stay on the Page, and passes still count for 3 days.' },
        { title: 'Look over the buyers', detail: 'In Claims and buyers, check the names. If Facebook hid some, a card called Who are they? lists them. Tap Open the comment, see who it is, type the name and tap Save.' },
        { title: 'Make the orders', detail: 'Tap the Make orders button. Every buyer’s pieces from this drop go on one order.', example: 'Five claims from three people make three orders.' },
        { title: 'Pick, pack and ship', detail: 'The orders sit in Pick and pack beside your live orders. Scan each tag into its box like always.' },
        { title: 'Send the totals', detail: 'Invoice your buyers the same way you do after a live. A wall drop doesn’t take payment on its own.' },
      ],
      tip: 'If somebody passes after their piece is already on an order, a card on the drop’s page says so. Tap Take it off, and the next person in line gets it.' },
    { kind: 'learn', title: 'When something looks wrong', text: 'Most problems have a plain reason and a quick fix.',
      table: { head: ['What you see', 'What it means', 'What to do'], rows: [
        ['Didn’t post', 'Facebook said no, or the connection dropped', 'Look on the Page first. If it isn’t there, tap Try again'],
        ['Shopper (name hidden by Facebook)', 'Facebook hides names until Meta approves the app', 'Type their name under Who are they? If a hidden shopper passes, take the piece off them with the × by hand'],
        ['Came in after the drop closed', 'The claim was late, so it isn’t counted', 'Add it by hand if you want to honor it'],
        ['The Page isn’t connected', 'Facebook signed the Page out', 'Reconnect it on Shared Page, under Host tools'],
        ['Isn’t in this drop', 'The shopper typed a number you didn’t post', 'Answer them and ask which piece they meant'],
      ] } },
    { kind: 'learn', title: 'Taking a drop down', text: 'Closing and taking down are different. Close claims leaves the posts on the Page, so people can still see what you sell and read the comments. Take down deletes the posts from Facebook, along with every comment on them, and that can’t be undone. The claims you already have stay in NovaScan. For most drops, closing is all you need. Take one down only when something is truly wrong, like the wrong photo or the wrong price.',
      visual: { type: 'compare', style: 'plain', left: { title: 'Close claims', items: ['Posts stay up', 'No new claims are counted', 'Passes still count for 3 days'] }, right: { title: 'Take down', items: ['Posts are deleted on Facebook', 'Their comments are deleted too', 'Claims you have are kept in NovaScan'] } } },
    { kind: 'quiz', q: 'The drop is over and everything went well. What should you do with the posts?', options: ['Take them down so the Page looks clean', 'Leave them up. Claims have closed on their own', 'Delete the comments'], answer: 1, why: 'Closed posts still show new shoppers what you sell and how fast it goes. Taking them down also deletes the comments, which are your record of who was first.' },
    { kind: 'recap', title: 'Key takeaways', points: [
      'A wall drop is a regular Page post that shoppers claim in the comments until a closing time you set.',
      'NovaScan reads the comments by itself. You can close the app.',
      'Until Meta approves NovaScan, post by hand when you want shoppers to see it.',
      'Keep the Live # in the post. That’s how the post and its claims are found.',
      'First comment gets it. Everybody after that goes in line, and a pass moves the line up.',
      'Wall claims and live claims come off the same shelf.',
      'Close claims keeps the posts. Take down deletes them and their comments.',
    ] },
    { kind: 'reflect', title: 'Plan your first drop', prompt: 'Which five pieces would you put on the wall first, and what day would you post them? Write down why you picked them.', placeholder: 'Pieces: … Day: … Why: …', example: 'Five pairs of earrings left from Tuesday, posted Thursday at lunch. The photos are clear, and they’re easy to ship.' },
    { kind: 'checklist', title: 'Try it this week', prompt: 'Tick these off as you go.', items: [
      'Pick two or three pieces with clear photos',
      'Write your message to buyers and read the preview out loud',
      'Post it by hand and tap Find my posts',
      'Comment SOLD from another account and watch it show up',
      'Comment PASS from that account and see the line move',
    ] },
  ],
}

export default lesson
