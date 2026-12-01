# Google Workspace email setup

The portal sends email through the **Gmail API**. It authenticates as a **service account with
domain-wide delegation**, impersonating one sender mailbox, and requests only the
`gmail.send` scope. Until this is set up, keep `MAIL_TRANSPORT=console`: emails are printed in
the API log and nothing leaves the machine.

> **Google changes its console screens, menu names and sending limits from time to time.** The
> steps below describe the flow; if a screen looks different, follow Google's current
> documentation (links at the end) rather than this file.

## Values you must supply

Every value below is yours to fill in; none has a usable default.

| Value                                                          | Where it comes from | Goes into                                                  |
| -------------------------------------------------------------- | ------------------- | ---------------------------------------------------------- |
| Sender mailbox, e.g. `noreply@yourcompany.com`                 | Step 1              | `GMAIL_SENDER`                                             |
| Google Cloud project                                           | Step 2              | (not in `.env`)                                            |
| Service account email                                          | Step 3              | `GOOGLE_SERVICE_ACCOUNT_EMAIL`                             |
| Service account private key (JSON key file)                    | Step 3              | `GOOGLE_PRIVATE_KEY` _or_ `GOOGLE_APPLICATION_CREDENTIALS` |
| Service account **client ID** (numeric "Unique ID")            | Step 3              | Admin console, step 4                                      |
| Public URL of the portal, e.g. `https://leave.yourcompany.com` | your hosting        | `APP_BASE_URL`                                             |
| Emails per minute you allow                                    | Step 8              | `EMAIL_RATE_MAX` (+ `EMAIL_RATE_WINDOW_MS`)                |

## Checklist

### 1. Choose the sender mailbox

- [ ] Create a dedicated Workspace user for sending, e.g. `noreply@yourcompany.com`
      (Admin console → **Directory → Users → Add new user**). It needs a Workspace licence
      that includes Gmail. **YOU FILL:** the address.
- [ ] Alternatively, use an existing mailbox. The address in `GMAIL_SENDER` must be **the
      impersonated user itself or a verified alias of it** ("Send mail as" in that user's Gmail
      settings, or an alternate email address added to the user in the Admin console).
      Only the display name changes per email (`"Priya Sharma via LeaveApp"`).
- [ ] Optional: in that mailbox, set an auto-reply or a filter, since people will reply
      to some emails. Most emails set **Reply-To** to the person concerned, so replies
      usually go straight to them.

### 2. Create a Google Cloud project and enable the Gmail API

- [ ] Open the Google Cloud console (`console.cloud.google.com`) with an account of your
      organisation and create a project (e.g. `leave-portal-mail`). **YOU FILL:** the project.
- [ ] **APIs & Services → Library**, search **Gmail API**, click **Enable**.

### 3. Create the service account and its key

- [ ] **IAM & Admin → Service Accounts → Create service account**, e.g. `leave-mailer`. It 
      needs **no** IAM roles on the project.
- [ ] Open the service account and copy its **email** (`...@<project>.iam.gserviceaccount.com`)
      and its numeric **Unique ID** (the OAuth client ID used in step 4).
- [ ] **Keys → Add key → Create new key → JSON**. A `.json` file downloads.
      If key creation is blocked, your organisation enforces the policy
      `iam.disableServiceAccountKeyCreation`; ask your Cloud administrator.
- [ ] **Keep the key secret:**
  - store it outside the repository (e.g. a secrets folder or your host's secret manager);
  - never commit it (`.gitignore` already excludes `.env` and `*service-account*.json`);
  - never paste it in chats or tickets;
  - rotate it if it leaks.
- [ ] The app never logs the key and redacts anything key-like from error messages.

### 4. Grant domain-wide delegation (Google Admin console)

A **super administrator** of your Workspace must do this.

- [ ] Admin console (`admin.google.com`) → **Security → Access and data control → API controls
      → Manage Domain Wide Delegation → Add new**.
- [ ] **Client ID:** the numeric Unique ID from step 3.
- [ ] **OAuth scopes:** exactly
      `    https://www.googleapis.com/auth/gmail.send`
      Grant nothing broader: this scope can only send mail, not read it.
- [ ] Save. The grant can take from a few minutes up to 24 hours to take effect.

### 5. Fill in `.env` (`apps/api/.env`)

```
MAIL_TRANSPORT=gmail
GOOGLE_SERVICE_ACCOUNT_EMAIL=        # YOU FILL (step 3)
GOOGLE_PRIVATE_KEY=                  # YOU FILL: "private_key" from the JSON, one line, keep the \n escapes
# or: GOOGLE_APPLICATION_CREDENTIALS=/path/outside/the/repo/leave-mailer.json
GMAIL_SENDER=                        # YOU FILL (step 1)
MAIL_FROM_NAME=LeaveApp
MAIL_SEND_AS_DOMAIN=                 # OPTIONAL: your domain, e.g. joulewise.com (see "Send as each person")
APP_BASE_URL=                        # YOU FILL: public URL of the portal
EMAIL_RATE_MAX=                      # YOU FILL (step 8)
EMAIL_RATE_WINDOW_MS=60000
```

With `MAIL_TRANSPORT=gmail` the API **refuses to start** if any of these is missing, and the
error names what is missing.

### Optional: send as each person (recommended when everyone is on your domain)

With `MAIL_SEND_AS_DOMAIN=joulewise.com`, an email about a person is sent **from that person's own
mailbox**:

- an employee's request goes **from `karan@joulewise.com`** to the approvers (HR and Admin);
- HR's decision goes **from `hr@joulewise.com`** (shown as "Priya Sharma (HR)") to the employee;
- each email also appears in the sender's **Sent** folder, and replies go straight to them.

**Nothing per employee is needed**: no passwords, no 2-step verification, no sign-in by anyone.
The one service account from step 3, with the delegation from step 4, is allowed by Google to send
as any user in your domain. The only requirement is that the email address stored in the portal
for each person is their real Workspace address (`name@joulewise.com`) and that they have an
active Gmail mailbox.

- [ ] Set `MAIL_SEND_AS_DOMAIN=joulewise.com` in `.env` (no other change; step 4's single
      `gmail.send` grant already covers every user in the domain).
- [ ] Still keep `GMAIL_SENDER` (e.g. `noreply@joulewise.com`): it sends what has no single
      author, such as company-wide announcements and automatic approvals, and it is the fallback.

What the app does for safety:

- It sends as a person only when their address ends with `@<MAIL_SEND_AS_DOMAIN>`; any other
  address (a guest, a typo) is never impersonated.
- If Google cannot send as a person (no mailbox, suspended account), the email is **not lost**: it
  is sent from `GMAIL_SENDER` as "<name> via LeaveApp" with Reply-To set to that person.
- Network errors and rate limits are retried as the person, as before.
- Domain-wide delegation lets the service account act as **any** user in the domain (limited to
  sending mail), so protect the key as described in step 3, and never use it for anything else.
- Each mailbox has its own daily sending limit, which also spreads the load. Check Google's
  current limits and still set `EMAIL_RATE_MAX` (step 8).

### 6. Send a test email

Postgres and Redis must be running.

```
npm run mail:test -- you@yourcompany.com
```

This builds the API and sends one email right away. On failure it prints the reason; see the
troubleshooting table below. An Admin can also use **Settings → Email → Send test email** in
the portal. Every attempt appears in the **Email log** (Admin).

### 7. Check SPF, DKIM and DMARC for your domain

These DNS records keep the portal's mail out of spam. Your DNS administrator sets them up; the
exact values come from Google and your DNS provider.

- [ ] **SPF:** the domain's SPF TXT record includes Google
      (Google documents the `include:` value to use).
- [ ] **DKIM:** Admin console → **Apps → Google Workspace → Gmail → Authenticate email**.
      Generate the DKIM key, publish the TXT record at your DNS host, then click
      **Start authentication**.
- [ ] **DMARC:** publish a `_dmarc` TXT record. Starting with a monitoring policy and
      tightening it later is common practice.
- [ ] Verify by opening a received test email → **Show original**: it should report
      `SPF: PASS`, `DKIM: PASS` and `DMARC: PASS`.

### 8. Choose the sending rate

- [ ] Look up Google's **current** sending limits for your Workspace edition (daily
      recipients, and per-minute API quotas for the Gmail API). They change, so check
      Google's documentation instead of trusting a number written here.
- [ ] Set `EMAIL_RATE_MAX` (emails per `EMAIL_RATE_WINDOW_MS`) comfortably below them.
      The limit is enforced across all workers.
- [ ] Announcements go out as BCC batches of `announcementBatchSize` recipients (Settings).
      Each recipient counts towards Google's daily recipient limit, so a large company may
      want a smaller batch size, fewer announced events (Settings → Notifications), or
      announcements switched off.

## How sending behaves

- With `MAIL_SEND_AS_DOMAIN` set, emails about a person are sent from that person's mailbox (see
  above); everything else comes from `GMAIL_SENDER`.
- Every email is first written to the **EmailLog** table (`QUEUED`) and then queued in Redis.
  If Redis was down, a sweeper re-queues it within five minutes.
- Network errors, HTTP 429, 5xx and Google rate-limit errors are retried: 5 attempts with
  exponential backoff, the first retry after 30 seconds.
- An invalid message or recipient (HTTP 400), and auth or delegation errors (401, 403,
  `invalid_grant`, `unauthorized_client`), are **not** retried. The email is marked `FAILED` at
  once.
- An auth or delegation failure, or 5 failures within an hour, sends every Admin an in-app
  **"Email setup problem"** alert, at most one per day.
- An Admin can retry a failed email from the Email log.

## Troubleshooting

| Error (in the Email log or `mail:test`)                                 | Likely cause                                                                                                                 | Fix                                                                                                          |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `unauthorized_client: Client is unauthorized to retrieve access tokens` | Domain-wide delegation is missing, has the wrong client ID or scope, or hasn't taken effect yet                              | Re-check step 4: the numeric client ID and the exact `gmail.send` scope. Wait up to 24 hours after a change. |
| `invalid_grant` (e.g. "Invalid email or User ID")                       | `GMAIL_SENDER` is not an existing, active Workspace user (impersonation needs a real user), or the server clock is badly off | Use a real licensed mailbox (step 1) and check the server time.                                              |
| `invalid_grant: Invalid JWT Signature`                                  | Wrong or rotated private key, or the `\n` escapes were lost when pasting                                                     | Paste `private_key` again, keeping `\n`, or use `GOOGLE_APPLICATION_CREDENTIALS`.                            |
| HTTP 400 _Invalid From header_ / mail sent from a different address     | `GMAIL_SENDER` is neither the impersonated user nor a verified alias                                                         | Make it the mailbox itself, or verify the alias for that user.                                               |
| HTTP 403 _Gmail API has not been used in project… or it is disabled_    | Gmail API not enabled in the service account's project                                                                       | Step 2.                                                                                                      |
| HTTP 403 _Delegation denied_ / _Precondition check failed_              | The user has no Gmail licence, or the scope wasn't granted                                                                   | Licence the sender (step 1) and check step 4.                                                                |
| HTTP 429 / _rateLimitExceeded_ / _userRateLimitExceeded_                | Over Google's sending limits                                                                                                 | Retried automatically. Lower `EMAIL_RATE_MAX` or the announcement load (step 8).                             |
| The API won't start: _MAIL_TRANSPORT=gmail needs: …_                    | A required value is missing from `.env`                                                                                      | Fill in what the message lists (step 5).                                                                     |
| Mail arrives in spam                                                    | SPF, DKIM or DMARC missing or failing                                                                                        | Step 7; check **Show original**.                                                                             |

## References (check these for current details)

- Google Workspace Admin Help: _Control API access with domain-wide delegation_
- Google Workspace Admin Help: _Gmail sending limits in Google Workspace_
- Google Workspace Admin Help: _Set up SPF_, _Set up DKIM_, _Set up DMARC_
- Gmail API reference: `users.messages.send` and usage limits
- Google Cloud: _Create and delete service account keys_
