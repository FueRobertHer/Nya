# Deployment

Nya runs on Vercel, with Upstash Redis for storage and Plaid for bank data. Bun is the runtime (`vercel.json` sets `bunVersion`).

- [1. Get Plaid API keys](#1-get-plaid-api-keys)
- [2. Create a Vercel project and Redis database](#2-create-a-vercel-project-and-redis-database)
- [3. Environment variables](#3-environment-variables)
- [4. Scheduled jobs](#4-scheduled-jobs)
- [5. Local development](#5-local-development)
- [6. Deploy](#6-deploy)
- [7. Install on your phone](#7-install-on-your-phone)
- [Email notices](#email-notices)
- [Brokerage and retirement connections](#brokerage-and-retirement-connections)
- [Bring your own sync](#bring-your-own-sync)
- [Security headers and the Content-Security-Policy](#security-headers-and-the-content-security-policy)
- [Preview deployments](#preview-deployments)

## 1. Get Plaid API keys

1. Sign up free at <https://dashboard.plaid.com/signup>.
2. Go to **Team Settings > Keys** and copy your `client_id` and `sandbox` secret.

## 2. Create a Vercel project and Redis database

1. Push this repo to GitHub.
2. In the [Vercel dashboard](https://vercel.com), import the repo as a new project.
3. Open the project's **Storage** tab, choose **Create Database**, pick **Upstash for Redis** (the Marketplace successor to the retired Vercel KV), and connect it to the project. This adds `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` to the project's environment variables. A store that was auto-migrated from Vercel KV uses the legacy `KV_REST_API_URL` and `KV_REST_API_TOKEN` names instead; the app supports both.
4. Add the environment variables in the next section under **Settings > Environment Variables**.

> **`Upstash Redis client was passed an invalid URL ... Received: "rediss://..."`:** `vercel env pull` sometimes writes a `rediss://...:6379` connection string into `UPSTASH_REDIS_REST_URL`, but the client needs the HTTPS **REST** endpoint (`https://<name>.upstash.io`). The app derives the REST URL from the host (`lib/storage.ts`), so a restart is enough. To fix the variable itself, set it to the `https://...` value, which Vercel exposes as `<db-name>_KV_REST_API_URL` (or the legacy `KV_REST_API_URL`).

## 3. Environment variables

Generate every secret or key with `openssl rand -base64 32`. [`.env.example`](../.env.example) lists them all with comments.

Eight of these are a feature switch's variable (`OPS_ENABLED`, `PLAID_BROKERAGE_LINK`, `RESTORE_ENABLED`, `RESTORE_CARRY_ON_ENABLED`, `LUNCHFLOW_ENABLED`, `API_WRITES_ENABLED`, `CLERK_ALLOWED_USER_IDS`, `CSP_MODE`): while set (to anything but blanks), the variable decides the switch, as it always has; unset, the switch's stored value does, and with none, its default, which is what the variable unset always did ([operations.md](operations.md#feature-switches)). The admin page (`/admin`, since the tax plan's F2) stores a value in each environment, and shows the variables still set; the variable wins until it is removed. A variable leaves Vercel only once F2 is the release before, a switch at a time once the admin page holds the same value ([operations.md](operations.md#feature-switches)), and `CLERK_ALLOWED_USER_IDS` and `OPS_ENABLED` stay the way to set up a new environment. The admin page's Environment card shows the rest of these as the app reads them, and whether each secret is set, never its value.

| Variable | Needed | Purpose |
| --- | --- | --- |
| `PLAID_CLIENT_ID`, `PLAID_SECRET` | yes | Plaid credentials. |
| `PLAID_ENV` | yes | `sandbox` to start; `production` for real banks. |
| `PLAID_ENCRYPTION_KEY` | yes | Encrypts Plaid access tokens and any data written before data keys existed. See [operations.md](operations.md#encryption-keys). |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | yes | Set by the Upstash integration. |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` | yes | Sign-in, from Clerk's API keys page: the production instance's on Production, a development instance's on Preview and Development. Without either, `next build` stops with an error, and a running server answers 503. Mark the secret key Sensitive. See [authentication.md](authentication.md#signing-in-with-clerk). |
| `CRON_SECRET` | yes | Authenticates the crons; Vercel sends it automatically. |
| `MASTER_KEY` | recommended | Envelope encryption master key. Save it in a password manager first. |
| `INGEST_SECRET` | optional | Authenticates scripted balance pushes to manual accounts. Unset keeps `/api/ingest/balance` closed. |
| `OPS_SECRET`, `OPS_ENABLED` | optional | Backups and other operations, only while you run one. `OPS_ENABLED` is the `ops` feature switch's variable ([operations.md](operations.md#feature-switches)); `OPS_SECRET` is always required. |
| `BLOB_READ_WRITE_TOKEN` | optional | Set for you when a private Blob store is connected; turns on nightly backups, and is the file store for receipts and documents. Connect the store to Production only ([operations.md](operations.md#turning-them-on)). |
| `ATTACHMENTS_QUOTA_MB` | optional | The most each account may keep of receipts and documents, in megabytes (a whole number from 1; 1024 is a good start). Unset, nothing new can be attached; files already attached stay reachable. Needs `BLOB_READ_WRITE_TOKEN` and `MASTER_KEY` ([operations.md](operations.md#receipts-and-documents)). |
| `BACKUP_KEEP_DAYS` | optional | Days of backups to keep (default 30). The deletion receipt and the public Security and Privacy pages read it (and whether a Blob store is connected), so what they say follows it. |
| `DATABASE_BACKUP_DAYS` | optional | The days the database host's own backups keep a copy (Upstash's Daily Backup keeps each for 1 or 3 days); `0`, the default, means they are off. Each holds the whole database, keys included, so the deletion receipt and the public pages add it to how long a deleted account's copies stay readable, and the receipts' nightly clean-up waits that long, and a day, before deleting a file no record names ([operations.md](operations.md#the-nightly-clean-up)). Invalid, the clean-up deletes no such file. See [operations.md](operations.md#per-container-data-keys). |
| `PLAID_WEBHOOK_URL` | optional | Public URL of `/api/plaid/webhook`. See [features.md](features.md#keeping-plaid-costs-down). |
| `PLAID_UNUSED_DAYS` | optional | Days before an unused connection is flagged (default 60, minimum 14). |
| `PLAID_BROKERAGE_LINK` | optional | The `brokerage-link` feature switch's variable ([operations.md](operations.md#feature-switches)). `1` offers **Connect a brokerage or retirement account** beside the bank option. Off by default, and turned on only after this release has run for a while. See [Brokerage and retirement connections](#brokerage-and-retirement-connections). |
| `RESTORE_ENABLED` | optional | The `restore` feature switch's variable ([operations.md](operations.md#feature-switches)). `1` offers **Bring back a download**, which brings a person's JSON download into an empty account ([data-export.md](data-export.md#bringing-it-back)). Off by default; turned on only after the release that reads what a restore writes has run for a while, and never rolled back past it once on. See [operations.md](operations.md#turning-on-restores). |
| `RESTORE_CARRY_ON_ENABLED` | optional | The `restore-carry-on` feature switch's variable ([operations.md](operations.md#feature-switches)). `1` lets an account a restore brought back from SimpleFIN or Lunch Flow be carried on by the account tracked in its place when its new access gives it other ids: Choose accounts asks which it is. Off by default; turned on a release after the one that reads what it writes, and never rolled back past it once on. See [operations.md](operations.md#carrying-a-restored-account-on). |
| `LUNCHFLOW_ENABLED` | optional | The `lunchflow` feature switch's variable ([operations.md](operations.md#feature-switches)). `1` offers **Connect with Lunch Flow** beside **Connect with SimpleFIN**. Off by default, and turned on only once Lunch Flow has confirmed in writing that people may use their own key in this app; never roll back past this release after. Turning it off again stops new connections only. See [Bring your own sync](#bring-your-own-sync). |
| `API_WRITES_ENABLED` | optional | The `api-writes` feature switch's variable ([operations.md](operations.md#feature-switches)). `1` lets a person make API tokens that update manual accounts' balances or make changes (manual accounts and their transactions, categories and tags) ([features.md](features.md#writing-through-a-token)). Off by default: every token reads only, as before. The developer, privacy and security pages describe writing as offered where it is turned on, whatever this says, since a switch can be on for some accounts and not others. Read when each request is served, but set in the deployment's environment, so a change takes a redeploy. Turned on only after the release that has it has run for a while; how to roll back is in [operations.md](operations.md#letting-api-tokens-write-and-rolling-back). |
| `MAX_TXN_BLOB_CHARS` | optional | Ceiling on one institution's stored transactions (default 8,388,608 characters). See [architecture.md](architecture.md#storage-and-encryption). |
| `CLERK_ALLOWED_USER_IDS` | optional | Who may sign in, by Clerk user id or email: the `sign-in` feature switch's variable ([operations.md](operations.md#feature-switches)). Needed for the first sign-in on a new environment. Keep your own id in it: it is the way back in ([authentication.md](authentication.md#getting-back-in)). |
| `CSP_MODE` | optional | The `csp` feature switch's variable ([operations.md](operations.md#feature-switches)). How pages send their Content-Security-Policy: `report-only` (the default), `enforce` or `off`. See [Security headers](#security-headers-and-the-content-security-policy). |
| `CONTAINER_ID` | optional | Which container is this deployment's own: the one the first sign-in claims, the admin's and the balance ingest's. See [operations.md](operations.md#containers). |
| `REDIS_PREFIX` | optional | Overrides the key namespace (defaults to the Vercel environment name, or `dev` locally). |
| `DEMO_USER_IDS` | optional | Every environment but Production: the two one-click demo accounts, Alex and Sam. See [authentication.md](authentication.md#demo-accounts). |
| `RESEND_API_KEY`, `MAIL_FROM` | optional | Email notices about bank connections that need you, and about each download of someone's data, new API token, restore, undo or emptying of an account, and the weekly summary for those who turn it on, sent through Resend. Both set turns them on; without them nothing is sent and the log says so once. See [Email notices](#email-notices). |
| `APP_URL` | optional | The app's public `https` address, for the link in a notice email (`http://localhost:3000` works locally). Unset, the email says to open Nya without a link, and no weekly summary goes: each must carry its link to turn it off. |
| `SITE_URL` | optional | Only when the app has an address of its own beside the site's: see [The app at an address of its own](#the-app-at-an-address-of-its-own). |

`APP_PASSWORD`, `SESSION_SECRET` and `NOTIFY_EMAIL` are no longer used: Nya signs in only with Clerk, and emails each account at its own verified address. Delete them from the host once you won't roll back past this release.

## 4. Scheduled jobs

Defined in `vercel.json`. Crons run only on the production deployment.

| Time (UTC) | Route | Job |
| --- | --- | --- |
| 13:00 | `/api/snapshot` | Records each container's daily net-worth snapshot, fetching from the [SimpleFIN and Lunch Flow connections](#bring-your-own-sync) people made beside Plaid, and sends the [email notices](#email-notices) about its connections, then the weekly summaries due that day. |
| 15:00 | `/api/snapshot/catchup` | Runs again for any container that failed, came back unclean, was deferred, or had nothing linked, and sends the weekly summaries still due. |
| 16:00 | `/api/backup` | Nightly off-site backup. |
| 16:30 | `/api/fx/fetch` | Fetches the European Central Bank's euro reference rates, published around 16:00 CET each working day, which a person's home currency converts with ([operations.md](operations.md#exchange-rates-and-rolling-back): on a preview or after a restore into an empty database, run it once by hand). |
| 17:00 | `/api/plaid/check-items` | Flags connections that cost money and do nothing. It starts no connection after 180 seconds, so it always answers inside its 300; the rest are checked the next day. |
| 17:30 | `/api/attachments/sweep` | Cleans up receipts and documents ([operations.md](operations.md#receipts-and-documents)). |

The admin has a page for the backup and the clean-up, **Nightly jobs** (`/admin/jobs`, admin only like Storage across accounts: anyone else gets the 404 any missing page gets). It is linked from Settings, Your data and privacy, and from each row of Home's Admin card when one fails. It shows when each job runs, when it last worked and last failed, and why, and **Run now** runs one exactly as its cron does (`POST /api/admin/jobs`), recording its outcome the same way. One run at a time, of either job, whoever started it: every run, from a cron or from **Run now**, holds a lock (`backups:job-running`) and lets it go when it ends, whether it worked or failed. So **Run now** waits only while a run is actually going, and the page names it and comes back on its own once it ends; a job that failed can be run again at once. A job that worked waits six minutes before it can be run again from there, so a second click doesn't repeat it. A cron that finds a run going waits up to 30 seconds for it; if it is still going, that night's run fails with the reason ("Not run: ... was still going after 30s"), shown like any other failure, and **Run now** runs it. The lock expires after six minutes, past the routes' 300-second limit, in case Vercel ended a run before it could let go. Under the two jobs, **Recent runs** lists the last 60 runs of either, newest first (`backups:runs`): when, who started it, how long it took, each attempt that failed with the step it failed at and why, the backup's step timings and its Vercel Blob calls sent again, the clean-up's counts, and a cron that didn't run because another was going. Vercel keeps a run's own log for only about an hour on the Hobby plan, so this is where a failed night's reason stays. A run writes its entry when it starts and again when it ends, so one that Vercel stopped at its 300-second limit shows as "no outcome recorded", with the step it had reached. A demo account is never the admin ([operations.md](operations.md#storage-across-accounts)). A clean-up the breaker held can't be run from there: it would hold again.

## 5. Local development

```bash
bun install
vercel link                  # connects this folder to the Vercel project
vercel env pull .env.local   # pulls Redis credentials and your other variables
bun run dev
```

`bun run dev` answers only this machine (it binds `localhost`, the first loopback address the name resolves to: `::1` on Windows, so open `http://localhost:3000`, not `http://127.0.0.1:3000`) and opens `/dev/flags`, where anyone signed in sets the feature switches of the `dev:` prefix ([operations.md](operations.md#feature-switches)). To try the app on a phone on your network, run `bun run dev:lan` instead: it answers the network, and `/dev/flags` is missing.

Why `localhost` and not `127.0.0.1`: Next.js renames any loopback address in a proxy's `req.url` to `localhost`, while its router keeps the `-H` address as its own origin. Clerk's proxy turns every request it lets through into a rewrite to `req.url`, so under `-H 127.0.0.1` that rewrite named another origin, Next.js proxied it to `http://localhost:3000`, which reached `::1` where nothing listened, and every page waited 30 seconds and failed with a 500. With `-H localhost` the two origins match. Any other loopback address (`127.0.0.1`, `::1`) brings the failure back.

Open <http://localhost:3000>; you are sent to `/sign-in` first. The dev server needs a Clerk development instance's two keys (`vercel env pull` brings Development's), and the app needs a container to exist: see [operations.md](operations.md#containers) for creating one. The first time, "Not allowed yet" shows your user id for `CLERK_ALLOWED_USER_IDS`.

Two checks worth running before you push:

```bash
bun run typecheck && bun run test
```

The tests need no Plaid keys and no network: storage and the Plaid client are faked. A few tests exercise the Lua scripts against a real Redis; they are skipped locally when none is available and fail under CI rather than pass unseen (CI installs one).

Next.js is pinned to an exact version (see `package.json`) and `next.config.js` enables `experimental.useTypeScriptCli`, so `next build` and `next dev` use the local native `tsc` (TypeScript 7). `proxy.ts` is the sign-in gate (Next's renamed middleware convention). `next.config.js` exports a function of the build phase and refuses a production build without both Clerk keys; `next typegen` loads it the same way. `next build` and `next typegen` read `.env.local` and `.env.production.local`, never `.env.development.local`, so a local build needs the two keys in `.env.local` (a development instance's test keys work). A local `.next` folder made before the password sign-in was removed still names its deleted pages, which breaks `bun run typecheck`: delete the folder and build again.

## 6. Deploy

```bash
vercel deploy --prod
```

Vercel gives you a free HTTPS domain automatically.

**Memory.** A download protected with a passphrase works out its key on the server with scrypt at age's own setting, which holds 256 MB for about a second (`lib/protected-download.ts`), on top of the decrypted data every download is made from. Downloads are few (five an hour per container), but protected ones that meet on one function instance add up, so leave the functions' memory at Vercel's default or above.

**No Plaid redirect URI to register:** the app sends Plaid no redirect URI (`app/api/create-link-token/route.ts`, `app/api/create-update-link-token/route.ts`), so the allowed redirect URIs list in the [Plaid Dashboard](https://dashboard.plaid.com) isn't checked, and an entry there changes nothing until the app sends one. A bank that signs in on its own site does it in a pop-up instead.

### The app at an address of its own

One address is enough, and is what a copy of Nya has unless you set this up. To keep a domain's own address for a page about Nya, give the app a subdomain:

1. Add both domains to the Vercel project (**Settings > Domains**), each to Production. Wait for the app's to answer.
2. Sign in at the app's address from a private window (one already signed in at the site's shares that session, so it would prove nothing), and open a bank update there, before anything is sent to it. Clerk's production instance covers every subdomain of its domain; if its dashboard limits which ones may use it, allow this one before step 4, while the site's address is still a way in. Its domain stays as it is: changing it in the dashboard issues new keys and signs everyone out.
3. On each device that has used Nya at the site's address, sign out there, and delete the app if it is installed. Signing out clears the balances the device keeps for offline use ([authentication.md](authentication.md)). They belong to that address, so once its pages are sent elsewhere, signing out at the new one doesn't reach them.
4. Set `APP_URL` to the app's address (`https://app.example.com`) and `SITE_URL` to the site's (`https://example.com`), for Production only, and redeploy. Setting `APP_URL` also starts the weekly summary for whoever turned it on, if email is set up.
5. When the page about Nya is ready to be seen, turn its feature switch, `home-page`, on for everyone ([operations.md](operations.md#feature-switches)). Until then the site's address goes to the app.

`SITE_URL` is the one host that serves the site: have Vercel redirect any other (`www`) to it. Behind a proxy of your own, pass the visitor's `Host` header on, which is the one read.

From then on `proxy.ts` sends a page asked for at the site's address to the same place at the app's, with a 307, before Clerk runs (its bare `/` shows the home page instead, once that is on for everyone). API calls answer at both, so Plaid's webhook and API tokens carry on. What a device keeps for itself starts over at the new address: the theme, Hide amounts (off until it is turned on again), and an installed app, added again from there (section 7). To go back, remove `SITE_URL` and redeploy.

## 7. Install on your phone

**iPhone (Safari):** open your deployed URL, tap the Share icon, then **Add to Home Screen**.

**Android (Chrome):** open your deployed URL, open the menu, then **Install app**.

## Email notices

When a bank connection needs you (a sign-in to redo, a connection to remove and make again, Plaid's warning that it will end, or an outage that has lasted three days), the daily snapshot emails once, again only if what it needs changes, and once more a week later if it still needs you. How that is decided is in [features.md](features.md#email-notices). Email goes through [Resend](https://resend.com)'s HTTP API, with no SDK (`lib/mail.ts`).

1. Create a Resend account and verify the domain you will send from (Resend's Domains page lists the DNS records to add).
2. Create an API key with sending access only, and set it as `RESEND_API_KEY` (mark it Sensitive in Vercel).
3. Set `MAIL_FROM` to an address on that domain, on its own or with a name: `Nya <alerts@example.com>`.
4. Set `APP_URL` to the app's public address, so each email links straight to the connection that needs attention on the Accounts tab.
5. There is no address to set: each account's notices go to its primary email address once Clerk has verified it, and to nobody else. Preview's demo accounts are never emailed.

The notices come from the daily snapshot, and crons run only on the production deployment ([Scheduled jobs](#4-scheduled-jobs)), so only production sends them. The record of what was sent is in the backups, so a restored copy doesn't send those again.

An email names the institution and what to do, and for a connection about to end, the day it ends as a UTC date, which is why it says "around". It never carries a balance, an amount or an account number. A send that fails is logged with Resend's status (never the message or the address) and tried again by the next run, at most one email per container per run; one that has nobody to go to is logged as that. Without `RESEND_API_KEY` and `MAIL_FROM`, nothing is sent and the connection's card on the Accounts tab is the only place a broken connection shows.

The emails go once every container's snapshot has run, so they never use the snapshots' time. They have 30 seconds in all, ending at the latest 285 seconds into the run (inside its 300-second limit), and each is started only if finding the recipient (3 seconds at most) and the send (4 seconds at most) can both end in time. They go one at a time, at most two a second (Resend's default rate limit); a 429 is waited out once when Resend asks for 2 seconds or less. What doesn't fit, and everything after Resend itself fails (no answer, a 5xx, still rate limited), waits for the next run, unmarked: the catch-up two hours later for an account whose snapshot came back unclean, which a broken connection's does, otherwise the next day.

**What the log tells you.** Problems on Nya's side are never emailed to anyone, so the log is where they show: each run lists the connections that fail for a reason on Nya's side, with Plaid's codes (`Connection notices: N connection(s) in M container(s) fail for a reason on Nya's side (INVALID_ACCESS_TOKEN (12))`). `INVALID_ACCESS_TOKEN` across every connection means `PLAID_ENV`, `PLAID_CLIENT_ID` or `PLAID_SECRET` is not the set the connections were made with, a Preview value on Production, say; `INVALID_API_KEYS`, that the client id and secret don't match. Put the settings back and the connections work as before: don't remove them, which would delete their stored transactions and leave them live, and billed, at Plaid. When emails about a cause on Plaid's side or one Nya can't place first become due on the same run in three or more containers with the same Plaid code, the run holds them back and says so, with the code and the day they go (`... those 3 email(s) are held back until October 7 (UTC), and go with that day's run if the problem is still there`); each later run says what is still held. Fix the setup in those three days and the breaks end with nothing sent; otherwise each email goes once, and is never held again. Holds are recorded within the run's mail deadline, a few at a time: one left unrecorded only means that email isn't held, and it goes with the next run. An email about a sign-in or a bank's own problem is never held.

**The weekly summary.** Each person can turn on one email a week about their week, in **Settings**, Your data and privacy ([features.md](features.md#the-weekly-summary)); it is off until they do. It needs `APP_URL` as well as `RESEND_API_KEY` and `MAIL_FROM`: every summary carries a link that turns it off without signing in (`/unsubscribe`), and the `List-Unsubscribe` and `List-Unsubscribe-Post` headers that let a mail app offer one-click unsubscribe, both on that address. Without it no summary goes, and the log says why once a run. It goes to the same address as the connection notices, never to a demo account, and comes from the daily snapshot, after the notices, within what is left of the same 285 seconds, at most 120 of them ([architecture.md](architecture.md#the-weekly-summary)); one that doesn't fit goes with the catch-up, or a day or two later. Like the notices, it never carries a balance, an amount or an account number. What to watch for in the log is in [operations.md](operations.md#email-and-the-weekly-summary).

**Downloads and API tokens.** Each download of someone's data, and each API token they make, sends them one email of its own, to the same address as the connection notices: when it happened (in UTC), the format and whether a passphrase protects it (for a download), and what to do if it wasn't them ([data-export.md](data-export.md#getting-a-copy), `lib/download-notice.ts`). It is sent as the download starts, or as the token is made, and never waited for: a failing or slow email service never holds up or fails either, and a send that fails is logged with Resend's status alone (`Download notice: not sent (email service status 503).`), tried once more under the same idempotency key after a rate limit, no answer, or an error of Resend's own (a 5xx), and not tried again after that. One that has nobody to go to is logged as that, and without `RESEND_API_KEY` and `MAIL_FROM` none is sent.

## Brokerage and retirement connections

**Connect a brokerage or retirement account** reaches 401(k) and IRA recordkeepers that the bank option can't list, since those offer Investments but not Transactions ([features.md](features.md#connecting-accounts)). Connections made with it have no Transactions, and the app decides alone whether one ever gets it: a first call for a connection's transactions starts Plaid's Transactions product, billed monthly until the connection is removed, so the transactions sync makes that call only for a connection holding a bank account or a card ([Keeping Plaid costs down](features.md#keeping-plaid-costs-down)).

A release from before this one has no such check, and calls for every connection's transactions on every load. So the option ships turned off, and the release that checks runs for a while before any connection without Transactions exists:

1. Deploy with `PLAID_BROKERAGE_LINK` unset. Only **Connect a bank or card** shows, and the route refuses a brokerage link token.
2. Leave it a week or so, through the daily snapshots. Connect one bank in that time, and check in the Upstash console that its record in `<prefix>:c:<id>:plaid:items` carries `"transactions_billed":true`: the link recorded what Plaid bills.
3. On a Preview deployment with `PLAID_ENV=sandbox`, set `PLAID_BROKERAGE_LINK=1`, connect a Sandbox brokerage with the new option, and check what nothing in Plaid's reference states: that update mode takes `additional_consented_products`, which **Allow transactions** relies on (a connection's card offers it once its first transactions call answered `ADDITIONAL_CONSENT_REQUIRED`). Signed in, run this in the browser console with the connection's id (its `item_id` in the `/api/net-worth` response):

   ```js
   await (await fetch('/api/create-update-link-token', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ item_id: '<item_id>', allow_transactions: true }) })).json()
   ```

   It must answer with a `link_token`, and the function log must not show an error just before it: that would be Plaid refusing the field, and the button falling back to a plain update that asks for nothing. Where a card does offer **Allow transactions**, press it too: Link must ask for consent to transactions, and the next load brings them in. Until this holds, keep the option off in Production.
4. Set `PLAID_BROKERAGE_LINK=1` on Production and redeploy. Any other value counts as off.
5. Connect a real 401(k) or IRA, and a brokerage account, with the new option. Each one's record should carry `"transactions_billed":false`: Plaid isn't billing Transactions on it. Its card on the Accounts tab shows its holdings and no error, and nothing on the Activity tab names it as failing.

From then on, never roll back to a release from before this one: see [operations.md](operations.md#rolling-back-once-the-brokerage-option-is-on). Turning the option off again hides the button and refuses new brokerage link tokens; connections already made with it keep working.

## Bring your own sync

**Connect with SimpleFIN** ([features.md](features.md#bring-your-own-sync)) needs no environment variable and nothing set up: it is offered to everyone beside the Plaid buttons, and each person brings and pays for their own SimpleFIN account. **Connect with Lunch Flow** is the same once it is turned on with `LUNCHFLOW_ENABLED=1`, which it isn't by default ([below](#turning-on-lunch-flow)). Neither costs the deployment anything.

- **Outbound HTTPS.** For SimpleFIN, the server reaches the host a person's Setup Token names, to claim it, and the host of the access that claim returns, to read their accounts (SimpleFIN Bridge, Redbark or another that speaks the protocol). For Lunch Flow it reaches `lunchflow.app` only (and `www.lunchflow.app`, should one redirect to the other), a fixed address that nothing a person pastes can change. Both are held to public addresses only ([architecture.md](architecture.md#connectors)). Vercel's functions reach the internet as they are; where outbound traffic is restricted, allow HTTPS to the servers your people use, and to those two hosts. The browser never talks to SimpleFIN or Lunch Flow, so the Content-Security-Policy needs nothing for them.
- **The daily fetch** runs inside `/api/snapshot`, beside Plaid's fetch, within 60 seconds per container (each request at most 20 seconds; a Lunch Flow fetch, a few requests account by account, at most four at a time, shares one such deadline). The day's total waits only for each connection's recent window; older history goes on while the snapshot is recorded and its emails are prepared, and the container's run waits for it before it ends. Beside Plaid's fetch it adds no time unless SimpleFIN or Lunch Flow is the slower, and 60 seconds is under Plaid's own worst case, so the email notices keep their time. A container with only these connections, which used to take a second or two, can take up to a minute when the service is slow, so on a busy night more containers may be left to the catch-up run. Crons run only on production, so elsewhere a connection is fetched only when someone chooses its accounts or presses **Refresh**.
- **Requests** are bounded per person: at most 8 fetches a day for all their connections together (SimpleFIN allows 24 per connection; Lunch Flow documents no limit), and 10 tokens claimed or keys checked an hour.
- **The access each connection gives** (SimpleFIN's Access URL, which holds the credentials, or the Lunch Flow API key) is encrypted like a Plaid access token and stored through the storage seam (`connector-secrets`), never in a person's download, a log or an error message, and never in a backup: it works on its own, so a backup must neither carry it nor bring one back after the person disconnected. A restore therefore ends every connection's access, and each person connects again (with a new Setup Token, or a Lunch Flow key); their accounts, history and transactions carry on. The counts of requests and claims are left out of backups too. Deleting an account deletes the access; ending it on SimpleFIN's or Lunch Flow's side is the person's to do there.

### Turning on Lunch Flow

Lunch Flow is off until you turn it on, for two reasons only you can settle:

- **Its terms.** Lunch Flow's documentation says its Personal API is for your own connected accounts, and points "an app that accesses other users' data" to its Platform API, a partnership. A hosted Nya looks like such an app from Lunch Flow's side, even though each person connects their own Lunch Flow account with a key they make and can delete, as Sure, Firefly III and ZeroSum's Plus plan let people do. Nothing in its terms that could be found forbids it, but ask Lunch Flow (hello@lunchflow.app) and have its answer in writing before you turn it on.
- **Rolling back.** Once anyone has a Lunch Flow connection, never roll back past this release: an older one can't read that person's connector accounts at all, SimpleFIN's included ([operations.md](operations.md#lunch-flow-and-rolling-back)).

Then:

1. On a Preview deployment, set `LUNCHFLOW_ENABLED=1`, connect your own Lunch Flow account with a key of your own, and check what couldn't be checked without one ([features.md](features.md#what-isnt-known-about-lunch-flow)). With the key, `curl -H "x-api-key: $KEY" https://lunchflow.app/api/v1/accounts` lists your accounts, and `…/accounts/<id>/transactions?from=<day>&to=<day>` an account's transactions. Check that the answer honours `from` and `to` (compare it with one asked without them); what its `total` counts, against the transactions it sends; that a card you owe on has a negative balance; and whether `lunchflow.app` answers itself or redirects to `www.lunchflow.app` (`curl -sI`), which would double each request. Ask Lunch Flow too about the last sync time per account it has planned: until there is one, a link at Lunch Flow that stops updating while it still lists the account as `ACTIVE` goes on giving the balance it last had, which Nya records each day as measured.
2. Set `LUNCHFLOW_ENABLED=1` on Production and redeploy. Any other value counts as off.

Turning it off again (unset it and redeploy) stops new Lunch Flow connections only. Those already made keep their daily update, **Refresh**, **Connect again**, **Choose accounts** and **Disconnect**, so nobody's accounts stop updating, or are left with nothing they can do about them, because of a switch they can't see. To end them, people disconnect them on the Accounts tab.

## Security headers and the Content-Security-Policy

Every response carries the same security headers, set in `next.config.js` so they also reach static files and the routes `proxy.ts` never sees: `Strict-Transport-Security` (two years, subdomains included, not preloaded), `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, a `Permissions-Policy` that turns off device features the app never uses, `X-Frame-Options: DENY`, and `Cross-Origin-Opener-Policy: same-origin-allow-popups` (not `same-origin`, which would cut a bank's sign-in pop-up off from Plaid Link). HSTS covers subdomains of the host Nya is served from: on `*.vercel.app` or a subdomain such as `nya.example.com` that is nothing else, but served at a bare domain it would require HTTPS on every subdomain of it.

Every page also gets a Content-Security-Policy, built per request in `proxy.ts` (`lib/security-headers.ts`, which says where each host in it comes from). Scripts run only with that request's nonce, or when loaded by one that has it (`'strict-dynamic'`); that is how Plaid Link's script, Clerk's scripts and Cloudflare's bot check arrive. Every page already renders per request (the root layout awaits `connection()`), so the nonce costs no static rendering. A browser sent to an `/api/` path that doesn't exist is shown the HTML 404 page, so any request that asks for HTML gets the policy; API calls answered with JSON get none.

It is the only Content-Security-Policy the app sends. A browser enforces every policy it is sent, and how Vercel combines a header from `next.config.js` with one of the same name from the proxy is not documented, so `next.config.js` sends none: framing is forbidden on every response by `X-Frame-Options`, and the enforced page policy says `frame-ancestors 'none'` as well. The report-only policy leaves `frame-ancestors` out, since browsers ignore it there and Chrome logs an error for it on every page.

`CSP_MODE` says how it is sent:

| `CSP_MODE` | Header | Effect |
| --- | --- | --- |
| unset or `report-only` | `Content-Security-Policy-Report-Only` | The browser logs in its console what the policy would block, and blocks nothing. |
| `enforce` | `Content-Security-Policy` | The browser blocks it. |
| `off` | none | No page policy. Framing stays forbidden by `X-Frame-Options`. |

Any other value counts as `report-only` and is logged once per instance, so a typo can never enforce by accident. The Security page (`/security`) says which mode the deployment is in.

### Checking it with a live session, then enforcing it

Plaid Link and Clerk load scripts, frames and connections that only a live session shows, so the policy ships in report-only mode. Check it once on a deployment that uses both, before enforcing it:

1. Deploy with `CSP_MODE` unset, Clerk keys set, and the Plaid environment you will run. Preview with `sandbox` first, then Production.
2. Open the deployment in Chrome in a window without extensions (a guest profile, or Incognito with extensions off), open DevTools on the **Console** tab, and tick **Preserve log**, so messages survive the redirects of signing in.
3. In the **Network** tab, click the request for the page itself and check its response headers include `content-security-policy-report-only` with a `'nonce-...'` and `'strict-dynamic'`.
4. Go through every flow:
   - sign out, open `/sign-in` and sign in with each method turned on in Clerk, including any bot check it shows, and off production with the Alex and Sam demo buttons too;
   - open the account menu, **Manage account**, each page of the account window (Data & privacy included), then sign out from it;
   - **Connect a bank or card** and finish Plaid Link with an ordinary institution (in sandbox: any, with `user_good` / `pass_good`) and with one that signs in on the bank's own site in a pop-up (in sandbox: Platypus OAuth Bank), then, with `PLAID_BROKERAGE_LINK=1`, **Connect a brokerage or retirement account** once too;
   - **Reconnect** and **Add or remove accounts** on a connected institution;
   - the Activity tab (merchant logos and category icons) and the Budgets tab;
   - the **Application** tab: the service worker is registered.
5. Read the console. Each violation is a line starting `[Report Only] Refused to load ...` (or `... to connect to`, `... to frame`) naming the URL and the directive. A clean pass has none. For each one from Plaid, Clerk or the app itself, add its host to the matching directive in `lib/security-headers.ts`, saying where it comes from, deploy, and go through the flows again.

   On Preview, the Vercel Toolbar (`vercel.live`) adds its own script and frame to the page, and its lines in the console are not the app's. Turn the toolbar off for the check (in the project's settings, or for your session from the toolbar's own menu), or skip the lines that name `vercel.live`. Never add it to the policy: Production shares it. Once Preview enforces the policy, the toolbar no longer loads there.
6. Do the same pass on an iPhone, the app's main platform: in Safari, and in the app installed to the Home Screen. Turn on Web Inspector on the phone (Settings, Safari, Advanced), connect it to a Mac, and open the page from Safari's Develop menu there; its console shows report-only violations too. Sign in, connect the pop-up bank, and open each tab.
7. When a pass is clean on Production too, set `CSP_MODE=enforce` on Production and Preview and redeploy. In the page's response headers, check that `content-security-policy` is there and that it contains `'nonce-` and `'strict-dynamic'`: that is the policy that protects the scripts, and the Security page should now say this copy enforces it. There should be exactly one `content-security-policy` header. If something in front of the app adds a second, the browser enforces both, so check the second only narrows what the first allows. Then go through the flows once more, on both platforms: anything missed now fails (Link doesn't open, sign-in stalls) with a `Refused to ...` error in the console.
8. If anything breaks after that, set `CSP_MODE=report-only` (or `off`) and redeploy. Nothing else changes.

There is no reporting endpoint: violations go only to the console of the browser that met them.

## Preview deployments

Every branch you push gets a stable URL, `https://nya-git-<branch>-<team-slug>.vercel.app`, which repoints to that branch's newest deployment on every push (slashes in a branch name become dashes). Each individual build also keeps an immutable `https://nya-<hash>-<team-slug>.vercel.app` that never moves, which is what to send someone when you mean one exact version.

This repo keeps a long-lived `preview` branch so that URL is predictable instead of changing with every feature branch, and gives it a domain of its own, `https://demo.nya.observer`: the public demo. Anything on `main` lands there on its own: [`.github/workflows/sync-preview.yml`](../.github/workflows/sync-preview.yml) merges `main` into `preview` on every push to `main`, which also triggers the deployment. It merges rather than resets, so a branch you merged into `preview` by hand (below) stays until it reaches `main`, and on a conflict it aborts and fails the run, leaving `preview` untouched for you to resolve by hand.

To see a branch that has *not* merged yet, merge it into `preview` yourself:

```bash
git checkout preview
git merge your-feature-branch
git push
```

A branch you merge into `preview` by hand is public on the demo as soon as you push it, before it reaches `main`.

Treat `preview` as a throwaway integration target, never a merge source: real work reaches `main` by pull request. If it tangles, `git reset --hard origin/main && git push --force-with-lease` starts it over.

Deployment Protection keeps every preview behind a Vercel login except the demo's domain: a domain of your own (this repo's is `demo.nya.observer`) assigned to the `preview` branch (**Settings > Domains**) and listed under Deployment Protection Exceptions (**Settings > Deployment Protection**, available on every plan), so anyone can open it, while each `nya-git-*` and `nya-<hash>` URL still asks for a Vercel account. A `?_vercel_share=` query parameter on one of those URLs carries visitors through without one. It is a credential, so rotate it under **Settings > Deployment Protection** if the link travels further than intended.

### What preview runs against

Preview is a public demo, so nothing about it is shared with production:

- **Its own Upstash database**, connected to **Preview** only (Storage, Create Database, then pick the Preview scope). The integration attaches its connection variables to every environment by default, so this has to be set deliberately, otherwise preview reads production's data.
- **Clerk keys from a development instance, never production's, and its own `PLAID_ENCRYPTION_KEY`**, added under Settings > Environment Variables with the **Preview** box ticked. The encryption key must match whatever encrypted the tokens in the database it reads (`lib/crypto.ts`), so a fresh database takes a fresh key. If you use a `MASTER_KEY`, give Preview its own or scope yours to Production only.
- **`PLAID_ENV=sandbox`**, so linked accounts are Plaid's fake ones.
- **Its own container**: create it as described in [operations.md](operations.md#containers), in the preview environment.

Nothing here is inherited from production. A preview without the Clerk keys doesn't build; one with them but nothing else builds, then fails at runtime.

### Demo access

Visitors open `https://demo.nya.observer` and get in without credentials through the two demo accounts, **Alex** and **Sam**: one-click buttons on the Clerk sign-in page, on Plaid's sandbox, on every environment but Production. They are the only one-click sign-in. See [authentication.md](authentication.md#demo-accounts). Wherever they may be offered, every response also carries `X-Robots-Tag: noindex` (`next.config.js`), so search engines leave the demo unlisted: Vercel sends the same on its own preview addresses, but not on a custom domain. Production never sends it.

To give one a year of realistic data (several banks, a card, investments, loans, budgets, goals and a Plan), sign in as it and use the Demo data card in Settings, which replaces whatever it holds with the scenario chosen; `scripts/seed-demo.ts` does the same from a terminal. Neither works on Production. See [authentication.md](authentication.md#resetting-the-demo-accounts).

### Gotchas

- Deploys fire on a push of a *new commit*. A branch pointing at a commit that has already been deployed will not rebuild; use **Redeploy** in the dashboard to force one.
- If no preview builds at all, check **Settings > Git > Deployment Branches**. It has to be "All Branches", or a pattern that matches the branch.
- The crons only run on production deployments. Call a route by hand with `CRON_SECRET` as a bearer token to exercise it on a preview.
- A preview's address needs no Plaid redirect URI: the app sends none ([Deploy](#6-deploy)).
