# Prime Money

A private money-management platform for a team.

- **Every member gets their own dashboard**: the money made in the selected month (use the arrows to see other months), monthly income and spending, 6‑month trend, spending by category, and a transaction list.
- **The admin sees everyone centrally**: team totals, a per-member table, and can open any member's dashboard.
- **Only the admin records money**: on a member's dashboard the admin clicks **Add income** (or **Record spending**) and can delete wrong entries. The member gets a phone notification. Members can't add or delete transactions themselves; they ask for money with fund requests.
- **Members create their own username and password the first time** via a one-time invite link from the admin, then log in normally after that.
- **Pots**: every income is split into Business 30%, Personal 30%, Savings 20% and Investment 20% (the admin can change the split on the Team page). Expenses come out of a pot (Personal by default).
- **Fund requests**: a member picks a pot, lists what they need with prices, and gives the bank account to pay into. The admin sees a badge on **Requests** (and in the browser tab), and can get an email for each new request (set the address on the Team page), then approves or declines with an optional note. Approving records the payout as an expense from that pot. The admin sends the money and attaches the transfer receipt (screenshot or PDF) when approving or later; the member can open it from their request.
- **Announcements**: the admin posts messages (Announcement, Important or Good news) from the Team page, to everyone or to one member only ("Send to"). They appear at the top of the dashboard (a private one is marked "Only you can see this"), members see a count on the bell, and each person can close them. They are stored as rows in the Notion Settings table titled `announcement · <type>`.
- **Member emails**: members add an email on sign-up or on their Account page (the admin can set it too). They are emailed when a request is approved, paid (receipt attached) or declined.
- **Daily metrics** (formerly Scouting): every day members tap **Log today's scouting** (on the Scouting page or the dashboard) and fill in their checklist in a pop-up: scouting messages (DMs), scouting comments (engagements), social media posts, responses, orders, whether they did their social media optimisation, and the podcasts they watched (who was speaking and what they learnt). The daily minimum is 40 scouting messages, 2 posts and 40 scouting comments (the admin can change it on the Scouting board); entries below it are saved but flagged. They can fix yesterday's entry. They see a streak and weekly/monthly totals, and today's progress against the minimum on their dashboard; the admin sees a team board and a dashboard card (who has logged today, who hit the minimum, 7-day totals, streaks) and each member's history. At 7pm (Lagos) members who haven't logged get a reminder by email and phone notification.
- **Goals**: each month members write goals and send them to the admin (who gets an email). Goals can't be edited or deleted, only added and ticked off — ticked goals are struck through. Goals also show on the dashboard (the admin sees team progress there). Unfinished goals can be carried over to the next month. The admin sees everyone's progress and can leave a comment: the member gets a phone notification and an email, the comment shows as a highlighted banner at the top of their dashboard (and counts on the bell) until they read it, and it stays pinned at the top of their goals.
- **Phone notifications**: the site can be installed as an app (Chrome: **Install app** / **Add to Home screen**; iPhone: **Share → Add to Home Screen**). Each person turns notifications on from the dashboard prompt or the Account page. They then get a normal phone notification, which opens the right page when tapped, for: new fund requests, goals and scouting as soon as a member logs it, with their numbers (admin), request approved / paid / declined, goal comments, announcements, and the evening scouting reminder. iPhones only get notifications when the app is opened from the Home Screen (iOS 16.4 or newer).
- **To-do list**: every member has a private list for the day (To-do list in the menu). Add tasks with an optional start and end time, tick them off, edit or delete them; tasks are sorted by start time, marked "Now" or "Overdue", and a progress bar shows how much is done. When a task's end time passes and it isn't ticked off, the member gets a phone notification. The reminders are sent by `/api/cron/todo-reminders`, which a GitHub Actions schedule (`.github/workflows/todo-reminders.yml`) calls every 5 minutes; for minute-exact reminders you can also point a free pinger such as cron-job.org at that URL every minute. The list clears at midnight (Lagos time) so each day starts fresh. Stored in the Settings table (`todo:<member>:<day>` rows; older days are removed automatically).
- **Incentives**: the admin creates rewards on the Incentives page: a name, the reward, what has to be achieved (typed in their own words) and the dates, then awards it to whoever achieves it. Optionally the app can track it automatically from scouting (days hitting the minimum, days in a row, messages, comments, posts, responses, podcasts), goals completed or income, and unlock it by itself. Members see what's up for grabs with a progress bar, what they've won, and who else unlocked each one. Everyone is notified about new incentives; the member and the admin are notified when one is unlocked, and the admin can tick "Reward given". An incentive can also be won **again and again**: "Every time they achieve it" (e.g. ₦2,000 per prospect; award ×1 or ×5 at once) or "Every week" (e.g. punctuality; one award per week, no end date needed). With a cash value per award the app adds up what each member has earned and what is still to give; "Mark given" settles it. Stored in the Settings table (`incentives` and `incentive_win:…` rows).
- **Income alerts**: when the admin adds income to a member's account, the member's phone gets a notification, and the admin's confirmation says whether it reached them or that they haven't turned notifications on. 🔔 on the Team page marks members with notifications on.
- **Phone menu**: on phones, the ☰ button at the top opens a slide-in menu with every section, the currency switch, the Available box and Log out. A red dot on ☰ means something is waiting (e.g. fund requests). On computers the sidebar stays as it is.
- **Library**: two tabs. *Team library*: the admin adds books (uploads a PDF, or adds a link) and everyone can download them; the team gets a notification for each new book. *My library*: each person's private list of books they've read (title, author, pages, date finished) with totals; nobody else can see it, not even the admin. "I read it" on a team book adds it to your list. PDFs are stored in Vercel Blob (the `BLOB_READ_WRITE_TOKEN` variable) and uploaded straight from the browser, so large files work. Each book can have a picture (its cover): add it with the book or later with "Add picture" / "Change picture"; photos are shrunk in the browser before upload and stored in Blob too (`book_cover:<book>` rows in Settings).
- **Profile pictures**: everyone can add, change or remove their own picture on the Account page. It shows in place of their initials across the app (top bar, Team, requests, scouting, goals, incentives). After picking a photo you position it in a round frame (drag to move, pinch / slider / mouse wheel to zoom); the framed part is saved at 400×400 and stored in Vercel Blob (`avatar:<member>` rows in Settings); a replaced picture is deleted.
- **Podcast**: the admin pastes the day's YouTube link (optionally for a later day, and with a note); everyone sees it as a YouTube-style card (thumbnail with length, channel picture, title, "channel · views · age") and tapping it plays the video right inside the app (YouTube embedded player; videos whose owner blocks embedding open on YouTube instead). The team gets a notification when today's podcast is posted. Members only ever see today's podcast (future and past days are never sent to them); the admin also sees scheduled and earlier days. Speakers rotate by day (default Dan Lok on Mondays, then Myron Golden, alternating, starting again every Monday); the page shows the week's rotation, and the admin can change the order. Podcasts can also be planned ahead in `src/podcast-plan.json` (date, YouTube id, title, channel, length): they are added to their day automatically and announced to the team from 7:00 that morning (by the same 5-minute scheduler as the to-do reminders); the admin can still remove any of them. Stored in Settings (`podcast:<day>`, `podcast_rotation` and `podcast_plan:<id>` rows).
- **Daily checklist extras** (in the Daily metrics form): screenshots of the messages sent (at least one whenever scouting messages are logged; none needed on a day with 0 messages; uploaded to Vercel Blob, shrunk in the browser, up to 10 a day), Upwork proposals and Fiverr offers sent with a short note each, and, when a podcast was posted for that day, "Did you watch it?" (required) with an optional lesson. The admin sees all of it on each member's scouting log and who watched on the Podcast page. Stored in new columns on the Scouting table (Screenshots, Upwork proposals/notes, Fiverr offers/notes, Watched podcast, Podcast lesson), which the app adds itself the first time it saves; if Notion doesn't allow that, the extras are kept inside "Podcasts data" instead.
- **Yearly goals**: the Goals page has two tabs. *Monthly goals* works as before; *Yearly goals* lets each member set goals for the year in eight categories (Business, Personal development, Event, Financial and material, Health, Academic, Relationship, Spiritual), tick them off as achieved, and plan next year ahead. The admin sees every member's yearly goals, and has a Team / My goals switch on both tabs to set their own monthly and yearly goals too. Stored in Settings (`ygoals:<member>:<year>` rows).
- **Goal reminder**: when someone opens the app (after the welcome animation), a card asks "Are you still working towards your goals?" with up to three of their unfinished monthly and yearly goals, which they can tick off right there; with no goals set it nudges them to set some. Shown every time the app is opened or refreshed.
- **Time polls**: the admin can ask the team when to hold something, e.g. the Holiday AI Bootcamp (`#/poll/ai-bootcamp`; polls are defined in `src/polls.json`). Members tap every time slot that works, star a favourite, mark days they can't make and add a note; they then see the tally. The admin sees who voted for what and who hasn't voted, gets a notification per vote, and taps "Pick this time" to set it, which notifies the team. Opening a poll link while signed out goes to the poll after signing in.
- **My whys**: every member writes the five reasons they want to do the business (five numbered boxes) plus anything more; the admin can read the team's whys under "Team whys". Stored in Settings (`whys:<member>` rows).
- **Opening animation**: when the app opens, the P rolls in, PRIME slides out of it, and the person is greeted ("Welcome back, Philips") before the dashboard appears. Tap to skip. People who turn off animations on their phone get a short fade instead.
- **Dollars and naira**: all amounts are kept in US dollars. The **$ USD / ₦ NGN** switch shows everything in naira, and amounts can be entered in either currency. The rate is the live market rate, or a fixed rate the admin sets on the Team page.

## Where the data lives

All data is stored in Notion, under the private page **Prime Money — App Database**, in these tables:

| Table            | What's in it                                                                 |
| ---------------- | ---------------------------------------------------------------------------- |
| **Members**      | One row per person: name, username, email, role, status, scrambled password  |
| **Transactions** | Every entry: member, type, amount in USD, original amount/currency, category |
| **Settings**     | Team name and the exchange rate                                              |
| **Fund Requests**| Each request: member, pot, items, total, bank details, status, note, receipt |
| **Scouting Log** | One row per member per day: DMs, posts, engagements, responses, orders, optimisation, podcast notes |
| **Goals**        | One row per goal: member, month, done                                        |
| **Library**      | Books in the team library (title, author, pages, file link)                  |
| **Reading Log**  | Each member's private reading list                                           |
| **Devices**      | Phones/browsers that get notifications (used by the app, don't edit)         |

Keep that page private. Don't edit the *Password hash*, *Invite token* or *Session version* columns by hand.

## Hosting (Vercel)

The website runs on Vercel and deploys automatically from the `main` branch. It needs these environment variables in the Vercel project settings:

| Variable         | Value                                                                                   |
| ---------------- | --------------------------------------------------------------------------------------- |
| `NOTION_TOKEN`   | The Internal Integration Secret of the "Prime Money" Notion integration (starts `ntn_`) |
| `SESSION_SECRET` | A long random string used to sign login cookies                                         |
| `RESEND_API_KEY` | Optional. API key from resend.com, used to email the admin about new fund requests      |
| `GMAIL_USER`     | Optional. Gmail address to send all emails from (can email any member)                  |
| `GMAIL_APP_PASSWORD` | Optional. A Google "app password" for that Gmail account (16 letters)               |
| `EMAIL_FROM`     | Optional. Sender name/address override                                                   |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | Keys for phone notifications (generate with `npx web-push generate-vapid-keys`). Changing them turns notifications off on every device until people turn them on again |
| `CRON_SECRET`    | Protects the daily scouting reminder (`vercel.json` runs it at 18:00 UTC = 7pm Lagos)    |
| `TEAM_TIMEZONE`  | Optional. Time zone for "today" in scouting and goals; default `Africa/Lagos`           |

Email: with Gmail set, emails go to the admin and to members. With only Resend (no verified domain), emails only reach the address that owns the Resend account, so members get none.

The Notion integration must be connected to the **Prime Money — App Database** page (page menu **•••** → **Connections** → add "Prime Money").

If the Notion tables are ever recreated, set `NOTION_MEMBERS_DS`, `NOTION_TRANSACTIONS_DS`, `NOTION_SETTINGS_DS`, `NOTION_REQUESTS_DS`, `NOTION_SCOUTING_DS`, `NOTION_GOALS_DS`, `NOTION_DEVICES_DS`, `NOTION_LIBRARY_DS` and `NOTION_READING_DS` to the new data source IDs.

## Christmas theme

The Christmas look is switched off (since 31 Dec 2026). Its files are kept in `public/christmas/` for next year:

- `christmas.js` and `christmas.css`: a big Santa cap that drops onto the logo in the opening animation, snow, "Compliments of the season" in the greeting, a string of lights along the top, light snow behind the pages, capped logos on the sign-in page, menu and wallet cards, and a candy-cane stripe on the active menu item.
- The capped app icons, favicon and logos (source: `brand/prime-team-icon-christmas.svg`). The original images are untouched in `public/`.

To switch it on again, undo these steps (the opening animation's greeting now reads "Compliments of the season" in `public/index.html`; change it back to "Welcome back" when the season is over):

1. In `public/index.html`, remove the `christmas.css` `<link>` and the `christmas.js` `<script>` (both marked with a "Christmas theme" comment).
2. Change `/christmas/` back to `/` in the icon paths of `public/manifest.webmanifest`, `public/index.html` (favicon, 192px icon, apple-touch-icon) and `public/sw.js` (notification icon).

Phones that added the app to the home screen may need it removed and added again to pick up a new icon.

## First use

1. Open the site. The first visit shows **setup**: pick the team name and create the admin account.
2. On the **Team** page, check the exchange rate (or set a fixed one).
3. Under **Invite a team member**, enter their name and send them the invite link (it is copied for you).
4. The member opens the link, chooses a username and password, and lands on their dashboard. From then on they log in normally.

If a member forgets their password, open them on the **Team** page and click **Reset login & get new link**. Their data is kept. You can also deactivate a member so they can no longer log in.

## Running locally

Requires Node.js 22.

```bash
npm install
npm start          # http://localhost:3000
```

Without `NOTION_TOKEN` the app uses temporary in-memory storage, which is handy for trying things out. Set `NOTION_TOKEN` (and `SESSION_SECRET`) to use the real Notion data.

```bash
npm test           # runs every scenario against in-memory storage and a Notion API stand-in
```

Code layout: `src/routes.js` (API), `src/store/notion.js` (Notion storage), `src/store/memory.js` (in-memory storage), `src/auth.js` (passwords, sessions), `src/rates.js` (exchange rate), `public/` (the web UI), `src/index.js` (entry point).

## Security notes

- Passwords are hashed with scrypt; they are never stored in plain text.
- Logins use a signed, HttpOnly cookie (14 days). Changing a password, resetting a member or deactivating them logs them out everywhere.
- After 8 wrong passwords an account is locked for 15 minutes.
- Members can only see and change their own records; only the admin can see everyone.
