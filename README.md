# Leave & WFH Management Portal

Employees request **Sick, Casual or Unpaid leave**, **work from home** or a **half day**. HR and Admin
approve or reject. Employees can also submit a **planned leave**: several days mixing Leave, WFH
and Office, decided once and approved automatically if nobody decides within 2 working days.
Everyone gets **in-app notifications** (live) and **email through Google Workspace**. Everyone can
see who is in office, working from home or on leave, within the visibility rules. Works on phones
from 360px up to desktop.

|              |                                                                                                                                                                                                                                                                                 |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Frontend** | Next.js 16 (App Router, file-based routing), React 19, TypeScript, Tailwind CSS 4, shadcn/ui (Radix), TanStack Query, Axios, React Hook Form + Zod, date-fns, Recharts (shadcn Chart)                                                                                           |
| **Backend**  | NestJS 11, Prisma 6, PostgreSQL, **Redis + BullMQ** (queues, timers), `@nestjs/event-emitter`, Gmail API (`googleapis`, service account) + nodemailer MailComposer, JWT in httpOnly cookies, bcrypt, class-validator, Swagger, throttler, helmet, Multer + `xlsx` + `csv-parse` |
| **Tooling**  | npm workspaces monorepo, ESLint (no `any`), Prettier, Jest + Supertest (API), Vitest + Testing Library (web)                                                                                                                                                                    |

---

## 1. Quick start

You need **Node 20+**, **PostgreSQL 14+** and **Redis 6.2+**, each a local install or Docker.

```bash
npm install                                  # installs both apps
cp apps/api/.env.example apps/api/.env       # then set DATABASE_URL (see below)
npm run db:deploy                            # create / migrate the tables
npm run db:seed                              # demo data, prints the demo logins
npm run dev                                  # API on :3000, web (Next.js) on :5173
```

Open **http://localhost:5173**. The API docs (Swagger) are at **http://localhost:3000/api/docs**.

The browser only ever talks to the web origin. Next.js rewrites `/api/*` to the NestJS API, whose
address comes from `API_URL` and defaults to `http://localhost:3000`, so the auth cookies stay
same-origin.

**On a phone on the same Wi-Fi:** open `http://<this computer's IP>:5173`, for example
`http://192.168.1.13:5173`. Use `http`, not `https`: the dev server has no certificate.
`allowedDevOrigins` in `apps/web/next.config.ts` lets `192.168.x.x` and `10.x.x.x` addresses
use the dev server; without it the page loads but the app never starts. Installing and phone
notifications need HTTPS, so test those on the deployed site.

### Redis

Redis holds the job queues (emails, announcements, planned-leave timers) and carries live
notifications between API instances.

- **Docker:** `npm run db:up` starts Postgres **and** Redis (port 6379, with AOF persistence).
- **Windows without Docker:** install Memurai Developer (a Redis-compatible Windows service),
  `winget install Memurai.MemuraiDeveloper`. It listens on 6379; the default
  `REDIS_URL=redis://localhost:6379` already points at it.

The API still starts and answers without Redis. Actions are never blocked. Emails stay `QUEUED` in
the database and are sent once Redis is back. Announcements run inline. The bell polls every
60 seconds instead of streaming. `GET /api/health` reports `redis: down`.

### Database options

- **Local PostgreSQL:** create an empty database (for example `leave_portal` in pgAdmin) and set
  `DATABASE_URL="postgresql://postgres:YOUR_PASSWORD@localhost:5432/leave_portal?schema=public"`.
  URL-encode any special characters in the password (`@` becomes `%40`).
- **Docker:** `npm run db:up` starts Postgres 16 on host port **5433**. The default `DATABASE_URL`
  in `.env.example` already points at it.

### Demo logins (after `npm run db:seed`)

| Account                  | Email                                                               | Password       | Notes                                               |
| ------------------------ | ------------------------------------------------------------------- | -------------- | --------------------------------------------------- |
| Admin                    | admin@acme.test                                                     | `Admin@123`    | staff account, no Apply page                        |
| HR (staff account)       | hr@acme.test                                                        | `Hr@12345`     | linked to Priya's employee account below            |
| Priya (employee account) | priya@acme.test                                                     | `Employee@123` | the HR person's own leave; only Admin may decide it |
| Employees                | rohan@, ananya@, vikram@, sneha@, karan@, meera@ (all `@acme.test`) | `Employee@123` |                                                     |

The seed places six months of requests around **today** in the company time zone. They include:

- approved Sick, Casual and Unpaid leave, half days and WFH;
- Sneha with 2 approved WFH days this month plus a pending 3rd that is over the limit;
- requests pending for more than 2 days;
- a pending request from Priya's employee account;
- last year's rollover, already done (carried days on Casual) with its audit trail.

**Running the seed again replaces all data.**

---

## 2. Scripts (run from the repo root)

| Command                            | What it does                                                                          |
| ---------------------------------- | ------------------------------------------------------------------------------------- |
| `npm run dev`                      | API (watch mode) and web (`next dev`) together                                        |
| `npm run build`                    | Production build of both apps                                                         |
| `npm run typecheck`                | Strict TypeScript check of both apps                                                  |
| `npm run lint` / `npm run format`  | ESLint / Prettier                                                                     |
| `npm test`                         | API unit tests (business rules)                                                       |
| `npm run test:e2e`                 | API end-to-end tests against the **seeded** database (they clean up after themselves) |
| `npm run test:web`                 | Frontend component tests                                                              |
| `npm run test:all`                 | API unit, web, and API end-to-end                                                     |
| `npm run db:deploy` / `db:migrate` | Apply migrations / create a new one in development                                    |
| `npm run db:seed` / `db:reset`     | Load demo data / drop, migrate and seed                                               |
| `npm run db:check`                 | Read-only consistency check: every balance's `pending`/`used` equals its requests     |
| `npm run db:up` / `db:down`        | Start / stop the Docker database and Redis                                            |
| `npm run mail:test -- you@co.com`  | Build the API and send one test email with the configured transport                   |
| `npm run start:worker -w apps/api` | Run the BullMQ workers in their own process (after `npm run build`; see Workers)      |

### Environment

`apps/api/.env`:

| Variable                                                                                | Default                  | Notes                                                                                                                                                        |
| --------------------------------------------------------------------------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `DATABASE_URL`                                                                          | -                        | required                                                                                                                                                     |
| `PORT`                                                                                  | `3000`                   |                                                                                                                                                              |
| `WEB_ORIGIN`                                                                            | `http://localhost:5173`  | CORS origin (only for direct API calls; the web app goes through the Next.js proxy)                                                                          |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`                                               | -                        | required, at least 32 characters, must differ. Generate: `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`                    |
| `JWT_ACCESS_TTL` / `JWT_REFRESH_TTL`                                                    | `15m` / `7d`             |                                                                                                                                                              |
| `COOKIE_SECURE`                                                                         | `false`                  | set to `true` behind HTTPS in production                                                                                                                     |
| `CRON_SECRET`                                                                           | empty (disabled)         | 24+ characters; enables `POST /api/cron/rollover` (sent in the `x-cron-secret` header)                                                                       |
| `NODE_ENV`                                                                              | `development`            | `production` disables the email preview route                                                                                                                |
| `REDIS_URL`                                                                             | `redis://localhost:6379` | `rediss://` for TLS                                                                                                                                          |
| `QUEUE_PREFIX`                                                                          | `leave`                  | key prefix of every queue (the e2e tests use their own)                                                                                                      |
| `RUN_WORKERS`                                                                           | `true`                   | run the queue workers inside the API; set `false` when `worker.main` runs them                                                                               |
| `MAIL_TRANSPORT`                                                                        | `console`                | `console` prints emails; `gmail` sends through the Gmail API                                                                                                 |
| `GOOGLE_SERVICE_ACCOUNT_EMAIL`, `GOOGLE_PRIVATE_KEY` / `GOOGLE_APPLICATION_CREDENTIALS` | -                        | gmail only; see `docs/google-workspace-setup.md`. Never commit the key                                                                                       |
| `MAIL_SEND_AS_DOMAIN`                                                                   | empty                    | e.g. `joulewise.com`: emails about a person are sent FROM their own mailbox (same delegation, nothing per employee); others and fallbacks use `GMAIL_SENDER` |
| `GMAIL_SENDER`, `MAIL_FROM_NAME`                                                        | -, `LeaveApp`            | the sending mailbox (gmail only) and the display name                                                                                                        |
| `APP_BASE_URL`                                                                          | `WEB_ORIGIN`             | public web URL for links in emails (required for gmail)                                                                                                      |
| `EMAIL_RATE_MAX`, `EMAIL_RATE_WINDOW_MS`                                                | -, `60000`               | queue-wide sending rate (required for gmail; check Google's current limits)                                                                                  |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`                                                 | empty (push off)         | phone / desktop push notifications. Generate the pair once: `npx web-push generate-vapid-keys`. Set both or neither; never change them afterwards (new keys cut off every subscribed device). Never commit the private key |
| `VAPID_SUBJECT`                                                                         | `mailto:admin@example.com` | a `mailto:` or `https://` contact for the push services (Google, Apple, Mozilla, Microsoft); use a real company address in production |

`apps/web/.env.local` (optional): `API_URL`, the NestJS base URL that `/api/*` is proxied to
(default `http://localhost:3000`). Next.js resolves rewrites **at build time**, so set `API_URL`
when running `next build` for production, not only when starting the server.

The API refuses to start, with a clear message, if any of these values are wrong. With
`MAIL_TRANSPORT=gmail`, the message lists every missing mail value.

### Google Workspace email

Follow **[docs/google-workspace-setup.md](docs/google-workspace-setup.md)**, a checklist that marks
every value you must supply. It covers:

- the sender mailbox, the Cloud project and the Gmail API;
- the service account and its key;
- domain-wide delegation (`gmail.send` only);
- `.env`, `npm run mail:test`, SPF/DKIM/DMARC, sending limits;
- a troubleshooting table.

Until then, `MAIL_TRANSPORT=console` prints emails in the API log. In development,
`GET /api/dev/email-preview` lists every template with sample data (HTML and plain text).

### Workers

By default the API process also runs the queue workers (`RUN_WORKERS=true`). To move them into
their own process:

1. Set `RUN_WORKERS=false` on the API.
2. Run `npm run start:worker -w apps/api` with `RUN_WORKERS=true`.

Settings changes reach the worker through Redis pub/sub, and a reload every 60 seconds catches
anything missed. Both processes shut down cleanly on SIGTERM.

### Deploying the full monorepo to Vercel

Root `vercel.json` configures **Vercel Services** so both `apps/web` (Next.js) and `apps/api`
(NestJS) deploy together under one Vercel project and domain (`/api/*` routes directly to `apps/api`,
everything else goes to `apps/web`):

1. Keep Vercel **Project Settings -> General -> Root Directory** at the repository root (`.`).
2. Add the backend environment variables in Vercel **Settings -> Environment Variables**:
   - Required: `DATABASE_URL`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` (32+ chars, must differ),
     `COOKIE_SECURE=true`, `NODE_ENV=production`.
   - Recommended: `REDIS_URL` (for live SSE notifications & rate-limiting), `WEB_ORIGIN` (your Vercel
     URL), `CRON_SECRET` (24+ chars, enables the daily Vercel Cron on `/api/cron/maintenance` and
     `/api/cron/rollover`), and `MAIL_*` if using Gmail.
   - For phone notifications: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT`. Use the
     same pair as your local `apps/api/.env`, and keep it forever.
3. On Vercel (`VERCEL=1`), `RUN_WORKERS` defaults to `false`, and emails, announcements and push
   notifications execute inline so no separate worker daemon is required.
4. Run `npm run db:deploy` (and `npm run db:seed` for initial setup) once against your Postgres
   database before using the deployed app.

---

## 3. Project layout

```
apps/
  api/
    prisma/            schema.prisma, migrations/, seed.ts
    scripts/           check-consistency.ts (npm run db:check)
    src/
      auth/            login, refresh, JWT guard, @RequirePermissions / @RequireAnyPermission
      settings/        cached SettingsService, per-key validators, defaults (single source of truth)
      roles/           roles CRUD (HR / ADMIN can never get leave.apply), GET /permissions
      users/           users CRUD, status, password reset, role assignment, linked accounts, balances
      leave-types/     leave types as data (balance / no balance, paid, carry forward)
      holidays/        CRUD, CSV/XLSX import, recalculation of pending requests
      calendar/        month view with server-side presence visibility
      requests/        request-rules.ts + wfh-limit.ts (pure), apply/edit/cancel, approve/reject/reverse
      approvals/       approval routing (pure, requester groups + linked accounts) and the approvals list
      dashboard/       employee summary, presence, staff dashboard (counts, attention, trend, activity)
      rollover/        year-end carry forward (pure rules, dry run, idempotent run, cron)
      balances/        BalanceLedgerService: the only code that changes balance numbers
      events/          event names + typed payloads; DomainEventsService (record in tx, publish after commit)
      queue/           BullMQ connection, queue/job/channel constants, RedisService, gated worker base
      config/          env validation and registerAs configs (redis, queue, mail)
      notifications/   in-app notifications: recorder (same tx), live SSE via Redis, fan-out job
      mail/            transports (gmail / console), EmailLog, email queue, templates, Admin endpoints
      leave-plans/     planned leave: segment rules (pure), evaluator, decisions, auto-approval jobs
      maintenance/     purge-old and requeue-stuck-emails jobs
      audit/           AuditService (writes inside the caller's transaction)
    test/              end-to-end suites (Supertest)
    src/worker.main.ts standalone worker process (same modules, no HTTP server)
  web/
    src/
      app/             Next.js routes: (auth)/login, (app)/dashboard, apply, approvals, holidays,
                       presence, notifications, admin/{users,roles,settings,email}; layout.tsx, providers.tsx
      proxy.ts         Next.js 16 proxy (formerly middleware.ts): redirects to /login without a session
      auth/            AuthProvider, guards, navigation built from permissions
      components/ui/   shadcn/ui primitives; components/ also holds the shell, status badges, page bits
      features/        dashboard (employee + staff), calendar, presence, apply, plans, approvals,
                       notifications (bell, page, live stream), email (log), holidays, users,
                       roles, settings, login
      lib/             api client (silent token refresh), types, dates, query keys, URL filters
```

---

## 4. How it works

### Configurable, not rigid

Every business rule lives in the `Setting` table (key plus JSON), is read through a cached
`SettingsService`, and can be edited on **Settings**.

- A missing or corrupt value falls back to the default, so the app keeps working.
- Every change is recorded in the audit log.
- **Reset to defaults** covers every key below.
- Roles, permissions and leave types are data too. Records that other data depends on are
  deactivated, never deleted.

| Setting                       | Default                    | Effect                                                               |
| ----------------------------- | -------------------------- | -------------------------------------------------------------------- |
| `weekendDays`                 | `[0, 6]`                   | greyed out, never counted, cannot be picked                          |
| `allowPastDates`              | `true`                     | past dates only get an info note                                     |
| `enforceLeaveBalance`         | `true`                     | `false` allows over-balance with a warning and an `overBalance` flag |
| `maxNegativeBalance`          | `0`                        | how far below zero a balance may go when enforcement is on           |
| `wfhMonthlyLimit`             | `2`                        | WFH days per calendar month                                          |
| `wfhLimitMode`                | `WARN`                     | `WARN` (flag, still allowed), `BLOCK` (rejected at submit), `OFF`    |
| `allowHalfDay`                | `{leave: true, wfh: true}` | half day per request type                                            |
| `allowEditPendingRequest`     | `true`                     | employees may edit pending requests                                  |
| `approvalRouting`             | see below                  | who decides whose requests                                           |
| `allowSoleAdminSelfApproval`  | `true`                     | sole-Admin fallback when nobody else can decide                      |
| `carryForwardMaxDays` / `Min` | `5` / `0`                  | clamp for the days carried at year end                               |
| `carryForwardTargetLeaveType` | `Casual`                   | type that receives the carried days                                  |
| `employeePresenceVisibility`  | `TODAY_ONLY`               | or `TODAY_AND_FUTURE`                                                |
| `pendingAlertDays`            | `2`                        | pending longer than this goes to Needs attention                     |
| `hotspotThresholdPercent`     | `30`                       | share of employees away that marks a busy day                        |
| `companyTimezone`             | `Asia/Kolkata`             | defines "today" and the WFH months                                   |

### Roles and two accounts for HR / Admin

| Role     | Permissions                                                                                            | Menu                                                   |
| -------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------ |
| EMPLOYEE | `dashboard.view`, `leave.apply`, `request.view_own`                                                    | Dashboard, Apply Leave                                 |
| HR       | `dashboard.view`, `dashboard.insights`, `approvals.manage`, `holidays.manage`, `presence.view_history` | Dashboard, Approvals, Holidays                         |
| ADMIN    | everything HR has + `users.manage`, `roles.manage`, `settings.manage`                                      | Dashboard, Approvals, Holidays, Users, Roles, Settings |

- **Only employees apply.** HR and Admin have no Apply page, and the apply API returns 403 for
  them. The Roles page and API refuse to grant `leave.apply` to the HR and ADMIN system roles.
- **Linked accounts.** An HR or Admin person has a staff account and an employee account. On
  **Users**, Admin sets the staff account's _Linked account_. The person takes their own leave and
  WFH from the employee account.
  - The link is one-to-one and only one hop deep.
  - A staff account can't be given a role that applies for leave while it is linked, and the
    linked employee account must keep such a role.
- **Tracked employees** are active users whose role has `leave.apply`. Only they count in
  headcount, presence and "In office", and only they hold balances. Staff accounts are therefore
  excluded, so nobody is counted twice.
- The **API** enforces every permission. The UI only hides what a role cannot use. The user and
  role are re-read on every request, so changes apply immediately.

### Approval routing

- **Requester group:**
  - an employee account linked from an HR staff account is `LINKED_HR`;
  - one linked from an Admin staff account is `LINKED_ADMIN`;
  - everyone else is `EMPLOYEE`, including accounts linked from a custom role.
- **Default routing:** `{ "EMPLOYEE": ["HR","ADMIN"], "LINKED_HR": ["ADMIN"], "LINKED_ADMIN": ["ADMIN"] }`.
  So HR's own leave is decided by Admin only.
- **Same person.** Nobody may decide a request from their own account or their linked account
  (checked in both directions).
  - Exception: if no other eligible approver exists and `allowSoleAdminSelfApproval` is on, an
    Admin may decide it, and the audit log records "self-approved, no other approver".
- **What staff see.** The approvals list and every pending count only include requests the viewer
  may decide.

### Leave types, balances and WFH

- **Types:**
  - **Sick 10** and **Casual 10** have balances (20 paid days in total). Unused days carry forward.
  - **Unpaid** has no quota. It never touches balances; only the days taken are tracked.
  - WFH never touches balances either. All balance moves go through `BalanceLedgerService`, which
    ignores types without a balance.
- **Balance formula:** `remaining = allocated + carriedForward - used - pending`.
  - Submitting adds to `pending`.
  - Approving moves `pending` to `used`.
  - Rejecting or cancelling releases `pending`.
  - Reversing an approved request refunds `used`.
- **Working days** exclude weekends and company holidays; a half day counts as 0.5. A request that
  crosses the year boundary is split by year and checked against each year's balance.
- **WFH limit** (per calendar month, company time zone):
  - A request is measured against the employee's APPROVED and PENDING WFH **submitted before it**
    (half day = 0.5), month by month.
  - When it goes over the limit, `exceedsWfhLimit` is set and the behaviour follows the mode:
    - **WARN:** the employee sees an amber alert, for example "You already have 2 WFH days in
      December. This request is your 3rd (limit 2). You can still submit it." The approver card
      shows "{Name} has already taken n WFH day(s) in {Month} (limit 2). This request makes it
      n+x." with the dates.
    - **BLOCK:** the request is rejected at submit.
    - **OFF:** no check.
  - Editing, cancelling, rejecting or reversing a request, a holiday change, and a change to the
    limit or mode all recheck the later WFH in the affected months.
- **Overlap and concurrency:**
  - Two pending or approved requests may not share a working day, except two half days in
    different sessions.
  - Request changes lock the employee row, and decisions lock the request row
    (`SELECT … FOR UPDATE`), so a request can never be decided twice.

### Year-end carry forward

- **Calculation**, for each tracked employee:
  - `unused` = Σ over carry-forward types of `max(0, allocated + carriedForward - used - pending)`
  - `carried` = `clamp(unused, carryForwardMinDays, carryForwardMaxDays)` (0 to 5 by default);
    days above the cap lapse.
- **Result:** next year's balances are created at the default allocation, and the carried days are
  credited to `carryForwardTargetLeaveType` as `carriedForward`.
- **Running it:**
  - from **Settings → Carry forward**: preview (dry run), then run;
  - or from a scheduler: `POST /api/cron/rollover` with `x-cron-secret: $CRON_SECRET`.
  - In December it closes the current year; in any other month it rolls over last year.
- **Safety:**
  - It is **idempotent**. A `rolloverDone:<year>` row in `Setting` is written in the same
    transaction, under an advisory lock, so a second run (even a concurrent one) is refused, and the
    cron call reports `alreadyDone`.
  - The run is audit-logged as `balances.rollover`.
- **New year before the rollover:** balances are created lazily with `carriedForward = 0`, and Admin
  sees "Year-end rollover not run" under Needs attention.

### Presence visibility (enforced by the API)

| Viewer                               | Own entries | Others, today | Others, past | Others, future                   |
| ------------------------------------ | ----------- | ------------- | ------------ | -------------------------------- |
| Employee                             | all dates   | yes           | **no**       | per `employeePresenceVisibility` |
| HR / Admin (`presence.view_history`) | -           | yes           | **yes**      | yes                              |

- **Calendar:** the API never returns other people's names for a date the viewer may not see. It
  marks the day `othersHidden`, and the tooltip says "Colleagues' availability is visible for today
  only."
- **Presence page:** asking for such a date falls back to today, and the response and the page say
  so.
- **How presence is computed:** from approved requests, never stored. A half day shows an AM/PM tag
  and doesn't count as In office. Weekends and holidays show "Weekend" or "Holiday" instead of a
  list.

### Dashboards (`/dashboard`)

- **Employee:**
  - cards for Sick and Casual (with a "+N carried forward" badge), total paid leave, Unpaid taken
    this year, and WFH this month (amber at the limit: "Next WFH request will show a warning");
  - a paid-leave donut with a table view;
  - the calendar (HoverCard on desktop, Popover on touch);
  - today's presence, with tabs, search and a department filter.
- **Staff** (`dashboard.insights`), with no balance cards and no donut:
  - today's counts, pending approvals first;
  - Needs attention (up to 10 items);
  - who's out, with a 7-day strip;
  - absence by month (stacked Sick / Casual / Unpaid / WFH, 3 / 6 / 12 months, this year or a
    custom range);
  - recent activity (Admin also sees configuration changes);
  - the calendar.
- **Every number is a link**, for example `/approvals?status=PENDING&flag=WFH_LIMIT` or
  `/presence?date=today&status=WFH`. All list filters live in the URL.

### Planned leave

An employee picks a date range and marks each working day **Office**, **Leave** (Sick, Casual or
Unpaid, optionally a half day) or **WFH**. Weekends and holidays are greyed out and never count.

- **Segments.** The server turns the days into segments: consecutive days with the same action and
  leave type form one segment, even across a weekend or holiday. An Office day splits them, and a
  half day is always its own segment. Each segment is an ordinary request, so balances, presence,
  the calendar, the WFH limit and the trend chart work unchanged.
- **Validation.** The same rules as a single request, checked **in aggregate**. Segments are
  evaluated in date order, and each one sees the earlier ones as pending requests:
  - the balance is checked across segments;
  - the WFH monthly limit counts the whole plan, across months;
  - overlap is checked against existing requests and inside the plan.

  The plan and all its segments are created in **one transaction**: any failure leaves nothing.

- **One decision.** Approve or reject covers every day (rejecting needs a comment). Plan rows and
  segments are locked with `SELECT ... FOR UPDATE`, so two approvers can't both decide.
  Employees cancel a pending plan; only an approver cancels an approved one, with a refund. A
  segment can't be decided, edited or cancelled on its own (409).
- **Auto-approval.** `autoApproveAt` is the submission time plus `plannedLeaveAutoApproveWorkingDays`
  working days, at the same time of day in the company time zone, skipping weekends and holidays.
  - A delayed BullMQ job fires at that moment, and a reminder goes to approvers one working day
    earlier.
  - Before approving, the job re-checks balance and overlap. If they fail, it records
    `autoApproveSkippedReason` and leaves the plan for a person.
  - The database time is the source of truth: a sweeper every 10 minutes catches plans whose
    timer Redis lost.
  - Automatic approvals have no approver (`isAutomatic`, audit actor `null`) and show as
    "Automatic".

### Notifications and email

Requests, approvals and plans only **emit domain events**; they never import notifications or mail.

1. **Inside the transaction:** the in-app notifications for the direct recipients (requester or
   approvers) are written with the change, so they can't be lost and a rollback leaves none.
2. **After commit:** the event is published:
   - The new rows are pushed live over **SSE** (`/api/notifications/stream`, through Redis pub/sub
     `notif:user:<id>`, heartbeat every 25 seconds). The stream ends when the access token
     expires; the client refreshes and reconnects, and falls back to polling every 60 seconds.
   - Personal **emails** are recorded in `EmailLog` and queued.
   - An approval queues the company-wide **announcement** job: in-app rows in chunks of 500, and
     BCC email batches of `announcementBatchSize`. It never includes the reason, and shows the
     leave type only when `announceShowLeaveType` is on.
3. **Delivery rules:**
   - Every row has a `dedupeKey` (`<event>:<entity>:<recipient>`), so retries never duplicate.
   - Channels can be switched per event (`notificationChannels`): In-app, Email and Push (phone
     notifications, see "Phone notifications (Web Push)").
   - **Comp-off:** submitting a claim emits `compoff.submitted`. The in-app rows (written with the
     claim) and one email (`compoff-submitted`, Reply-To the employee) go to the people who decide
     it: active HR and Admin by the approval routing (an HR person's own claim goes to Admin only),
     never the employee or their linked account, and never a manager who is not in the routing.
     Neither message contains a location.
   - **Comp-off decision:** approving or rejecting a claim emits `compoff.approved` or
     `compoff.rejected`. The employee who made the claim gets an in-app row (written with the
     decision, linking to `/apply?tab=comp-off`) and one email (`compoff-approved` or
     `compoff-rejected`, From "<Approver> (HR) via LeaveApp", Reply-To the approver). The approved
     message says how many days were added and to which leave type; the rejected one carries the
     approver's reason. Nobody is notified about their own action (a sole Admin deciding their own
     claim sends nothing). Both events have their own `notificationChannels` entry.
   - A listener failure is logged and never reaches the user.
4. **Email sending:**
   - Network errors, 429, 5xx and rate limits are retried: 5 attempts, starting at 30 seconds.
   - An invalid message or auth/delegation error fails at once and alerts the Admins in-app (also
     on 5 failures within an hour), and adds a Needs-attention item.
   - Every 5 minutes, emails stuck in `QUEUED` are requeued.
   - Admins see everything in **Email log** (`/admin/email`) and can retry.

### Frontend routing and auth

- **Routing:** file-based routes under `src/app`. The `(app)` layout is the auth guard plus the shell
  (collapsible sidebar on desktop; a bottom tab bar on mobile with at most 5 tabs, extras under
  "More", and 44px touch targets).
- **Cookies:** the API sets httpOnly JWT cookies scoped to `/api`. It also sets a non-secret
  `has_session` marker on `/` with the refresh token's lifetime.
- **`src/proxy.ts`:** checks only that the marker exists and redirects to `/login?next=…`. Access
  decisions are made by the NestJS guards. Paths with a file extension (manifest, icons, favicon)
  are never redirected, so the app stays installable.
- **Phones:** the calendar header wraps onto two lines on narrow screens and the Sync button is
  icon-only below 640px, so no page is wider than the screen. A wider page used to move the
  bottom bar off screen and made the avatar menu push the page sideways.

### Install as an app (PWA)

The portal can be installed on Android, iPhone, iPad and desktop. It opens full screen from the
home screen, with the Joulewise icon.

- **Pieces:**
  - `src/app/manifest.ts` is served at `/manifest.webmanifest`. It sets the name "Leave
    Portal", `start_url` `/dashboard`, `display: standalone`, theme `#DC2626` and the icons.
  - The icons are built from `apps/web/scripts/assets/joulewise-logo.png` (the joulewise.com
    favicon), recoloured to the portal red `#DC2626`, by `node scripts/generate-icons.mjs`, run
    from `apps/web`. Re-run it when the logo or colour changes. It writes `public/logo.png` (the
    logo next to "Leave Portal" in the sidebar, top bar and login page, via
    `components/layout/BrandLogo.tsx`), `src/app/icon.png` (browser tab), `src/app/apple-icon.png` and
    `public/apple-touch-icon.png` (iOS home screen), and `public/icon-192.png`,
    `public/icon-512.png` and `public/icon-maskable-512.png` (Android), plus
    `public/badge-96.png`, the white silhouette Android shows in the status bar for a push
    notification.
  - `appleWebApp` metadata in `src/app/layout.tsx` sets the iOS home-screen title and full
    screen mode.
- **Install card** (`src/features/pwa/InstallPrompt.tsx`), on signed-in pages only:
  - On Android and desktop Chrome or Edge it appears when the browser offers installation, with
    **Install** and **Not now**.
  - On iPhone and iPad, which have no install prompt, it explains Safari's Share → **Add to Home
    Screen**.
  - It is never shown inside the installed app. **Not now** (or declining the browser prompt)
    hides it for 30 days.
  - It sits just above the phone bottom bar, and at the bottom right on tablet and desktop.
- **A service worker for push only, never a cache:**
  - `public/sw.js` handles push notifications (see the next section) and nothing else. It has no
    `fetch` handler, so pages and data always come from the network.
  - Nothing is cached offline, because the app shows private data (leave, attendance,
    location). A cached copy could show stale or someone else's data on a shared phone.
  - Installing does not depend on it: Chrome and Edge's own installability check reports no
    errors either way.
- **Good to know on iPhone:**
  - The installed app may keep its own login, separate from Safari, so people may need to sign
    in once inside the app.
  - The check-in location permission may be asked again inside the installed app.
  - The install card only appears for signed-in users. Installing works from any page.
- **Needs HTTPS:** browsers allow installing only on HTTPS, or on `localhost`. Vercel provides
  HTTPS.

**Manual check on real devices.** Emulation can't prove these:

| Device | Check |
|---|---|
| Android phone, Chrome | The install card appears. **Install** adds the Joulewise icon to the home screen. The app opens full screen, with no browser bar, on the dashboard (or on login when signed out). |
| iPhone, Safari | The card shows the Share → Add to Home Screen steps. After adding, the icon has a white background and the title "Leave Portal". The app opens full screen. |
| iPad, Safari | Same as iPhone. The card sits at the bottom right. |
| Installed app (all) | No install card. The bottom bar stays at the bottom while scrolling. The avatar menu doesn't move the page. Check-in asks for location and works. |
| Any phone | Calendar Sync icon opens its popover inside the screen. The on-screen keyboard on Login and Apply doesn't hide the field being typed in. |

### Phone notifications (Web Push)

Every notification that lands in the bell can also reach the person's phone or computer **while
the app is closed**, like a chat app: lock screen, notification shade, and the unread count on
the app icon. It uses standard Web Push, with no app store and no Firebase project.

**Turning it on (each device separately):**

- **Profile → Phone notifications:** an on/off switch for this device, with a plain status line
  (on, off, blocked in the browser, not set up on the server, or "add the app to your Home
  Screen first" on iPhone).
- **Inside the installed app:** a one-time card, "Get notified on this phone", with **Turn on**
  and **Not now** (hidden for 30 days).
- The browser then asks "Allow notifications?". On iPhone that question is only allowed right
  after a tap, so **Turn on** asks before anything else.

**Where it works:**

| Device | Needs the app on the Home Screen? | Notes |
|---|---|---|
| Android (Chrome, Edge, Samsung Internet) | No | In the browser and in the installed app. |
| iPhone / iPad | **Yes**, iOS 16.4 or later | Apple allows web push only for the Home Screen app. In a Safari tab the switch is disabled and explains why. |
| Desktop (Chrome, Edge, Firefox) | No | Arrives while the browser runs, even in the background. |

It needs **HTTPS**, or `http://localhost` on the computer itself. A phone opening the dev server at
`http://192.168.x.x:5173` can use the app but not push or installing (the browser treats that
address as not secure). Test phones on the deployed HTTPS site.

**How it works:**

1. When someone turns it on, the browser gives this device a push subscription (an address at
   Google, Apple, Mozilla or Microsoft, plus encryption keys). `POST /api/push/subscriptions`
   saves it in `PushSubscription` for the signed-in user. A device that belonged to another
   account moves to the new one.
2. Every notification row already goes through `NotificationStreamService.publish` (live bell)
   after its change commits. The same rows go to `PushService.deliver`, so push follows exactly
   the bell's recipients and rules: approvers for new requests, the employee for decisions,
   everyone for announcements.
3. With workers, each row becomes one `push` queue job (job id `push:<notificationId>`, 3 tries),
   so it is never sent twice. On Vercel it is sent inline, like email.
4. `PushService.send` encrypts the title, message, link and unread count with `web-push` (VAPID)
   and sends it to each of the person's devices. Personal notifications use high urgency, which
   wakes a sleeping phone; announcements use normal urgency. A phone that is off still gets it
   within 24 hours.
5. `public/sw.js` shows it. A tap opens the linked page in the app.

**Rules and safety:**

- **Not sent:** to inactive users, for notifications already read in the app, or for events whose
  **Push** switch is off. Settings → Notifications has a Push column next to In-app and Email.
  Push needs In-app on, because it copies the in-app notification.
- **Lock screen:** the full text is shown, as decided. Anyone holding the phone can read it.
- **Sign out:** turns push off on that device first, so a shared phone stops getting the previous
  person's notifications.
- **Cleanup:** a device the push service reports as gone (uninstalled, permission removed) is
  deleted automatically. Deleting a user deletes their devices.
- **Addresses:** the API only sends to the real browser push services, so a crafted subscription
  cannot make the server call an internal address.
- **Endpoints:** every endpoint works on the signed-in user's own devices only.
- **Tests:** the e2e tests run with push off (`test/setup-env.ts`), so a test never reaches a real
  phone. The push suite uses a fake sender.

**Setup:**

1. Generate the key pair once: `npx web-push generate-vapid-keys`.
2. Put `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` in `apps/api/.env`, and the
   same three in Vercel's environment variables. Keep the pair forever: new keys cut off every
   subscribed device.
3. Without keys, push is simply off: the switch says "not set up on the server".

**Manual check on real devices** (deployed HTTPS site, keys set):

| Device | Check |
|---|---|
| Android, Chrome | Profile → turn on → Allow. Close Chrome and lock the phone. As HR, approve the person's request: the notification arrives with the JW icon, the full text and the status-bar badge. Tapping it opens the right page. |
| Android, installed app | Same, plus the unread count on the app icon. |
| iPhone, installed app (iOS 16.4+) | The "Get notified on this phone" card → **Turn on** → Allow. With the app fully closed and the phone locked, a decision arrives. Tapping opens the app on the right page. The icon shows the unread count. |
| iPhone, Safari tab | Profile shows the switch disabled with "add Leave Portal to your Home Screen first". |
| Any device | Turn it off in Profile: nothing more arrives. Sign out: nothing more arrives on that device. An admin switching an event's Push off: that event stops arriving. |

### Time and attendance

- **Stored in UTC, shown in the company zone.** Every moment (check-in, check-out, audit times) is
  stored as a UTC instant and returned by the API as an ISO 8601 string ending in `Z`. Nothing adds
  or subtracts hours. The screen formats it in the `companyTimezone` setting (`Asia/Kolkata`, IST,
  by default) through `apps/web/src/lib/time.ts` (`formatTime`, `formatDate`, `formatDateTime`,
  `companyDay`, `companyMonth`, `companyYear`). The browser's own zone is never used for
  attendance, so the same instant reads the same on every computer. The zone comes from `GET
  /settings`; until it loads, IST is used.
- **The server owns the time.** `checkInAt` and `checkOutAt` are set by the API; the check-in and
  check-out bodies accept no time or date, and any extra field is rejected with 400. One check-in
  and one check-out per day (a repeat is 409).
- **The company day.** A record's `date`, "today", the calendar month and the monthly summary use
  the company zone, never the server's zone or UTC. A check-in at 00:30 IST (19:00 UTC the day
  before) belongs to the IST day.
- **Whose clock?** The API stamps check-in and check-out with its own clock, so the server's
  date and time must be right (use NTP). A user changing the date on their own computer cannot move
  a stamp, because the browser never sends a time. `GET /attendance/today` returns `serverNow`.
- **On screen.** The web app keeps a server clock (`syncServerClock`, fed by `serverNow`) and
  measures "now" from it with `performance.now()`. The check-out dialog's "worked so far", the
  default month and year, and "x ago" texts use it, never the computer's date.
- **Calendar marks (own days only).** `GET /attendance/calendar?month=YYYY-MM` (needs
  `attendance.mark`) returns a `state` for each marked day, derived on read in the company zone. A
  day is green (`COMPLETE`) only when both check-in and check-out exist. Check-in only is
  `IN_PROGRESS` today (amber outline) and `MISSING_CHECKOUT` on a past day (amber, "Check-out
  missing"): it is never counted as absent. `ABSENT` keeps the existing rules (past working day from
  `attendanceStartDate`, no record, not covered by full-day leave or WFH that needs no check-in).
  The shared calendar shows these marks only to users with `attendance.mark`, so HR and Admin
  calendars are unchanged and nobody sees a colleague's attendance. A check-out refreshes the marks
  at once. The monthly summary is unchanged (it has no "present days" value).
- **Check-out asks first.** Every Check out opens one shared dialog (`CheckoutConfirmDialog`).
  Nothing is sent, and no location is requested, until it is confirmed. It shows the time worked so
  far and, when it is below today's requirement (halved on an approved half-day leave), an amber
  warning. It cannot be closed while the request runs, and only one request is sent.
- **Balances are read-only.** The Users page can show an employee's balances and their past
  adjustments, but there is no way to add or remove days by hand, and the `balances.manage`
  permission no longer exists. Viewing needs `users.manage`. Balances still change by themselves on
  holds, approvals, rejections, cancellations, reversals, comp-off credits and the year-end
  rollover. Existing `BalanceAdjustment` rows are kept.
- **Existing data.** Records were always stored as UTC instants, so no conversion was needed.

### Security

- httpOnly cookies, with the refresh token scoped to `/api/auth`;
- bcrypt for passwords;
- login rate-limited to 5 per minute;
- helmet;
- strict DTO validation, which rejects unknown fields;
- consistent error bodies `{ statusCode, error, message, details?, path, timestamp }`;
- post-login redirects that only accept same-site paths;
- the cron secret compared in constant time;
- passwords never logged.

---

## 5. API overview (`/api`, full detail in Swagger)

| Area          | Endpoints                                                                                                                                                                                                        |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Auth          | `POST /auth/login`, `/auth/refresh`, `/auth/logout`, `GET /auth/me`                                                                                                                                              |
| Attendance    | `POST /attendance/check-in`, `/check-out`, `GET /attendance/today`, `/mine?month=`, `/calendar?month=` (own marks), `/team?date=` (needs `attendance.view_all`) |
| Dashboard     | `GET /dashboard/summary`, `GET /dashboard/presence?date=YYYY-MM-DD\|today`, `GET /calendar?month=YYYY-MM`                                                                                                        |
| Staff         | `GET /dashboard/staff/today`, `/staff/attention`, `/staff/whos-out`, `/staff/trend?from=YYYY-MM&to=YYYY-MM`, `/staff/activity?limit=` (needs `dashboard.insights`)                                               |
| Requests      | `POST /requests/preview`, `POST /requests`, `GET /requests/mine`, `PATCH /requests/:id`, `POST /requests/:id/cancel` (needs `leave.apply`)                                                                       |
| Approvals     | `GET /approvals?status=&q=&department=&type=&leaveTypeId=&from=&to=&flag=WFH_LIMIT\|OVER_BALANCE\|OLD_PENDING\|LINKED_HR&id=`, `GET /approvals/filters`, `POST /approvals/:id/approve`, `/reject`, `/reverse`    |
| Holidays      | `GET /holidays?year=`, `POST /holidays`, `PATCH/DELETE /holidays/:id`, `POST /holidays/upload/preview`, `POST /holidays/upload/confirm`, `GET /holidays/template?format=csv\|xlsx`                               |
| Users         | `GET/POST /users`, `GET/PATCH /users/:id`, `PATCH /users/:id/status`, `PATCH /users/:id/role`, `PATCH /users/:id/linked-account`, `POST /users/:id/reset-password`                                               |
| Balances      | `GET /users/:id/balances?year=` (read-only, needs `users.manage`)                                                                                                                                                |
| Rollover      | `GET /rollover/status?fromYear=`, `POST /rollover/preview`, `POST /rollover/run`, `POST /cron/rollover` (`x-cron-secret`)                                                                                        |
| Roles         | `GET/POST /roles`, `PATCH/DELETE /roles/:id`, `GET /permissions`                                                                                                                                                 |
| Leave types   | `GET /leave-types[?includeInactive=true]`, `POST /leave-types`, `PATCH /leave-types/:id`                                                                                                                         |
| Settings      | `GET /settings`, `PATCH /settings/:key`, `POST /settings/reset`                                                                                                                                                  |
| Plans         | `POST /leave-plans/preview`, `POST /leave-plans`, `GET /leave-plans/mine`, `GET /leave-plans/:id`, `POST /leave-plans/:id/cancel`, `/approve`, `/reject`; `GET /approvals?type=PLAN&plan=` lists them            |
| Notifications | `GET /notifications?cursor=&unread=&limit=`, `GET /notifications/unread-count`, `POST /notifications/:id/read`, `POST /notifications/read-all`, `GET /notifications/stream` (SSE). Always the signed-in user     |
| Push          | `GET /push/public-key`, `POST /push/subscriptions` (save this device), `DELETE /push/subscriptions` (`{ endpoint }`). Always the signed-in user's own devices |
| Email (Admin) | `GET /admin/email/status`, `POST /admin/email/test`, `GET /admin/email/logs?status=&template=&from=&to=&cursor=`, `POST /admin/email/logs/:id/retry`; dev only: `GET /dev/email-preview/:template[?format=text]` |
| Health        | `GET /health` → `{ status, database, redis }`                                                                                                                                                                    |

Holiday upload format: CSV or XLSX with a header row containing `date` and `name`, in any column
order. Dates can be `YYYY-MM-DD`, `DD-MM-YYYY`, `DD/MM/YYYY`, or real Excel date cells.

---

## 6. Tests

- **Time zones.** The web suite must give the same strings on any machine: `npm run test:tz` (in
  `apps/web`) runs it under `America/New_York` and `Asia/Tokyo`. Run the API unit tests with
  `TZ=UTC npx jest` and again with another `TZ`. The e2e suites that use the real database
  rely on the machine's clock being correct.

- **API unit** (`npm test`):
  - **Request rules:** Unpaid and WFH never touch balances; the WFH limit in WARN, BLOCK and OFF
    modes, with half days, months, edits, and flag rechecks after cancel or reject.
  - **Carry forward:** the clamp (0 to 5, floor, cap), overdrawn types and pending days.
  - **Approval routing:** every requester group, same-person blocking through linked accounts, and
    the sole-Admin fallback on and off.
  - **Permissions:** the permission matrix, and the rule that HR and ADMIN never get `leave.apply`.
  - **Dashboard rules:** the presence visibility table and the monthly trend split.
  - **Settings:** validation and the min ≤ max and target-type checks.
- **API end-to-end** (`npm run test:e2e`, needs the seeded database):
  - **Access and auth:**
    - HR and Admin can't reach the apply API, and apply-on-behalf no longer exists;
    - login, the session marker cookie and the rate limit;
    - RBAC on the new endpoints.
  - **Accounts and approvals:**
    - linked-account invariants;
    - routing for LINKED_HR and LINKED_ADMIN, and the sole-Admin fallback;
    - pending counts that match each viewer's approvals list.
  - **WFH limit:** the end-to-end flow including the approver card and `flag=WFH_LIMIT`.
  - **Visibility and headcount:**
    - an employee can't read past presence or calendar names through the API;
    - headcount counts the two-account HR person once.
  - **Rollover:** dry run, concurrent runs (exactly one succeeds), and the cron secret.
  - **Planned leave:** preview, atomic create, the aggregate balance, overlap, WFH WARN/BLOCK/OFF
    across months, one decision (with exact balances), cancel and refund, routing, the approver
    race, and auto-approval (fires once, the race with a manual approval, skip with a reason,
    sweeper, reminder).
  - **Events and notifications:** published after commit and never on rollback; a failing
    listener never fails the action; direct recipients in the same transaction; dedupe; cursor
    pagination; ownership isolation (user A can't read or mark user B's); the purge job; SSE
    delivery through Redis.
  - **Fan-out and email:**
    - the From name and Reply-To rules;
    - the announcement audience (excludes the requester's two accounts, de-duplicated) and BCC
      batches;
    - privacy, idempotency;
    - the EmailLog lifecycle, retry vs permanent errors, the Admin alert, stuck-email requeue
      and Admin endpoints.
  - Each suite removes what it creates. A global teardown removes notifications and email logs
    left behind by deleted test requests. Run `npm run db:check` afterwards to confirm the data is
    still consistent.
  - **Redis is required** for the live-stream and real-queue tests. Everything else also passes
    without it, which shows the degraded mode works.
- **Web** (`npm run test:web`): the proxy, navigation per role, `/apply` redirecting staff away,
  the login `?next`, the calendar (weekends, hidden dates, keyboard), the employee and staff
  dashboards (deep links), Presence URL filters and fallback, the apply form (Unpaid, WFH
  warning, BLOCK), approvals (WFH warning, URL filters), users (linked accounts), roles, and
  settings (WFH mode, carry forward, rollover, routing, visibility).

---

## 7. Decisions worth knowing

- **Versions:**
  - Prisma 6.19, because the schema's `url = env(...)` syntax was removed in Prisma 7.
  - Next.js 16 with React 19 and Tailwind 4, which current shadcn/ui requires.
  - Next 16 renamed `middleware.ts` to `proxy.ts`. It does the same job.
- **`xlsx`** is installed from the official SheetJS CDN (0.20.3), because the npm registry copy
  (0.18.5) has known vulnerabilities and this app parses uploaded files.
- **Readable by anyone signed in:** `GET /settings`, `GET /holidays`, `GET /leave-types` and
  `GET /calendar` (calendar names still follow the visibility rules). Changing them needs the
  matching permission.
- **WFH limit counting.** A request is measured against WFH **submitted before it**, so in "2
  approved + 1 pending" only the 3rd is flagged, not the first two.
- **Leave type columns:**
  - `hasBalance` is fixed when a leave type is created.
  - The old per-type `maxCarryDays` column is no longer used; the global carry-forward settings
    apply.
- **Migration from the previous version** (`20261127120000_leave_wfh_upgrade` and
  `20261127130000_staff_roles_and_routing`):
  - "Paid" requests and balances were remapped to Casual, and the type became Unpaid.
  - This year's Sick and Casual allocations became 10, except where usage was already higher (none
    were).
  - Staff role permissions and the routing format were converted.
  - Unused staff-account balances were removed.
  - Both migrations stop rather than guess if they meet data they cannot map.
- **Rollover timing:**
  - It runs once per year. Changes to the old year made after the rollover don't change what was
    carried.
  - It can run in December (closing the current year early) or later for last year.
  - The cron caller is recorded as the first active Admin.
- **Other behaviour:**
  - The Approvals "many teammates away" warning needs at least 2 department colleagues on leave
    **and** at least a quarter of the department.
  - A pending request that a holiday change leaves with 0 working days stays pending and is shown
    to the approver.
  - Tokens are stateless: logout clears the cookies, and deactivation takes effect on the next
    request.
  - Chart colours were checked for colour-blind separation, and every chart has a table view.

- **Planned leave and email (change request #2):**
  - `@nestjs/bullmq` 11 and `@nestjs/event-emitter` 3 are pinned (with `bullmq` 5 and `ioredis`
    5), because their newer majors are ESM-only and the API is CommonJS (Jest included).
  - `Approval.approverId` and `AuditLog.actorId` became nullable, meaning an automatic decision
    by the system. Foreign keys stay `RESTRICT`.
  - Notifications are deleted with their recipient.
  - Email retries: 5 attempts with backoff from 30 seconds (30 s, 1 m, 2 m, 4 m).
  - An approver who **reverses** an approved request or plan notifies the employee as well as
    the other approvers.
  - Auto-approved plan emails have no Reply-To; a manually approved plan replies to the approver.
  - Plan segments don't appear in "My requests". They are listed under "My plans" and in the
    Approvals plan card.

## 8. Still out of scope

SSO, per-user notification preferences, partial approval or editing of a submitted plan (cancel
and resubmit), reports and exports, Slack/Teams, calendar invites, digest emails, a manager
hierarchy, attachments, and applying on behalf of someone.
