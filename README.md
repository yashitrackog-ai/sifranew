# XENIUM Platform

Private legal drafting desk for a small team. A member signs in and chats with **OG sir**, a drafting assistant tuned for Indian law: legal notices, agreements, petitions, applications, and affidavits. Replies come from **Grok** (xAI) using any xAI account's API key, streamed into the chat, or from **sifra**, an external agent that answers through the bot API. There is no email and no public signup.

Accounts are created by an administrator. Each member sees only their own cases, messages, and files. The administrator manages accounts and does not see case contents.

## Stack

- Next.js (App Router) and React
- Drizzle ORM and Postgres
- Passwords hashed with bcrypt
- HTTP-only session cookies, same-origin checks, and a CSRF header
- Files in Vercel Blob when `BLOB_READ_WRITE_TOKEN` is set; a local directory otherwise

On Vercel, connect **Neon** (or Vercel Postgres) and **Vercel Blob** from the Marketplace. Both have a free tier. The app is one Next.js project: pages, route handlers, and the database client ship together.

Locally, if `DATABASE_URL` is unset, the app uses an embedded Postgres (PGlite) in `.data/pglite` and stores files in `.data/blobs`. That is for development and tests only. A Vercel deployment refuses to boot without `DATABASE_URL`, and refuses to store files without a Blob token, because a function disk is not a safe place for legal files.

## Scripts

```bash
npm install
npm run dev          # http://localhost:3000
npm test
npm run build
npm run db:migrate   # applies drizzle/ to DATABASE_URL; no-ops if it is unset
npm run create-admin
```

## Environment

Copy `.env.example` to `.env.local`.

| Variable | Required | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | On Vercel | Neon or Vercel Postgres connection string. Omit locally to use embedded Postgres. |
| `SESSION_SECRET` | Yes in production | At least 16 characters. Used for session-token hashing keys and login-attempt buckets. |
| `SIFRA_API_KEY` | To call the bot API | Bearer token for sifra. Also signs 15-minute attachment download URLs. |
| `ADMIN_SETUP_TOKEN` | To create the first admin over HTTP | Checked once. After an admin exists the setup route returns 410. |
| `BLOB_READ_WRITE_TOKEN` | On Vercel | Private Vercel Blob store. Browser uploads go directly to Blob, so files can be up to 25 MB despite the 4.5 MB function body limit. |
| `XAI_API_KEY` | No | Fallback xAI key for Grok. A key saved in **Assistant settings** takes priority. |
| `SIFRA_WEBHOOK_URL` | No | Optional POST when a member submits, revises, or sends a chat message. |
| `SIFRA_WEBHOOK_SECRET` | No | Sent as `X-Sifra-Webhook-Secret` when the URL is set. |
| `SIFRA_WEBHOOK_AUTHORIZATION` | No | Sent verbatim as the `Authorization` header on that POST. |
| `ADMIN_LOGIN_ID`, `ADMIN_PASSWORD`, `ADMIN_DISPLAY_NAME` | Only for `npm run create-admin` | Not read by the web app. |

Generate secrets with `openssl rand -base64 32`.

## First administrator

There is no signup form. Create the first admin once, either with the script or with the setup route. Both refuse to run after any admin account exists.

Script (reads the password from the environment, not from arguments):

```bash
ADMIN_LOGIN_ID=admin \
ADMIN_PASSWORD='choose-a-long-password' \
ADMIN_DISPLAY_NAME='Office Admin' \
npm run create-admin
```

HTTP, including against a deployed site:

```bash
curl -sS -X POST https://YOUR_DOMAIN/api/setup \
  -H "Authorization: Bearer $ADMIN_SETUP_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"loginId":"admin","password":"choose-a-long-password","displayName":"Office Admin"}'
```

A wrong token is 401. A second successful token after an admin exists is 410. You can remove `ADMIN_SETUP_TOKEN` from the host after that; with the variable unset the route is 404.

That admin signs in at `/login`, opens **People**, and creates the other accounts (login ID, password, member or admin). Disabling an account ends its sessions. Resetting a password ends its sessions. The last active administrator cannot be disabled or demoted.

Login IDs are trimmed, stored in lowercase, and may be an email address. They are 3–254 characters and may use letters, numbers, dots, dashes, underscores, `@`, and `+`. Passwords must be 10 to 200 characters.

## Deploy on Vercel

From a machine that is logged in (`npx vercel login`), or by importing the GitHub repo in the Vercel dashboard:

1. Import the project in Vercel, or run `npx vercel --prod`.
2. In the Vercel project, open **Storage** / Marketplace and add **Neon** (or Vercel Postgres). Accept the `DATABASE_URL` environment variable. Use the pooled connection string if Neon offers both.
3. Add **Blob** from the Marketplace and accept `BLOB_READ_WRITE_TOKEN`. The store must allow private blobs.
4. Set `SESSION_SECRET`, `SIFRA_API_KEY`, and `ADMIN_SETUP_TOKEN`. Optionally set `XAI_API_KEY`, `SIFRA_WEBHOOK_URL`, `SIFRA_WEBHOOK_SECRET`, and `SIFRA_WEBHOOK_AUTHORIZATION`.
5. Deploy. `vercel.json` runs `npm run db:migrate` before `next build`, which applies `drizzle/` to `DATABASE_URL`.
6. Create the first admin with the setup `curl` above, against the deployment URL.
7. Give each person their login ID and password in person. The app never sends mail.

Hobby (free) limits that matter:

- A request body through a function is about 4.5 MB. Member uploads use the Blob client upload when the token is set, so a PDF or DOCX up to 25 MB does not pass through the function.
- sifra can post a small result with multipart `curl` (under that body limit). For a larger result, use the upload grant below, upload straight to Blob, then post the reply with `blobFiles`.

A custom domain can be attached later in the Vercel project settings. No code change is required.

## Grok (xAI) assistant

An administrator opens **Assistant settings** in the side menu (`/admin/assistant`).

- **xAI API key.** Paste a key from any xAI account (console.x.ai → API Keys). **Test this key** sends a one-line request and loads the models that key can use; **Save key** stores it encrypted with AES-256-GCM, keyed from `SESSION_SECRET`. Only the last 4 characters are ever shown. A saved key overrides `XAI_API_KEY`; remove it to fall back to the env var. If `SESSION_SECRET` changes, the saved key can no longer be decrypted and the page asks for it again.
- **Model.** Defaults to `grok-4.7` (see https://docs.x.ai/docs/models). The list comes from the key's `/v1/models`; **Other…** accepts any model name.
- **Who answers.** *Grok* answers in the app. *External sifra bot* keeps the old behaviour: `SIFRA_WEBHOOK_URL` is called and sifra replies through the bot API. With Grok selected but no key configured, the desk falls back to the webhook.
- **Drafting instructions.** The system prompt. The default covers Indian court and agreement formats, BNS/BNSS/BSA with IPC/CrPC/Evidence Act equivalents, limitation, stamp duty, placeholders for missing facts, an "Assumptions and points to check" section, and a rule against invented citations. **Reset to default** restores it.

How a reply works: the member's message is saved, then the browser calls `POST /api/chat/reply`, which streams NDJSON events (`thinking`, `delta`, `done`, `error`). The server sends the system prompt, the last 40 messages of that member's own thread (trimmed to fit), text pulled from attached PDF and DOCX files (cached in `chat_attachments.extracted_text`), and images attached to the message being answered. The reply is saved even if the browser disconnects. Errors are shown in plain words (key rejected, out of credits, rate limited, model unavailable) with a **Retry** button.

## Using the app

1. Sign in at `/login`. You land on **Chat with OG sir**.
2. The side menu is **Chat with OG sir**, **People** and **Assistant settings** (administrators only), and **Sign out**.
3. The chat is a private thread, not tied to a case. Each person sees only their own messages. While a reply is outstanding it checks every 2 seconds, and every 10 seconds when the thread is idle. A badge appears when OG sir has replied.
4. Case filing stays available to the sifra bot API. The new-case form is not shown in the app.

## Bot API

Authenticate every call with `Authorization: Bearer $SIFRA_API_KEY`, except the short-lived download URLs returned by the work list (those carry their own signature and expire in 15 minutes). Base URL examples use `https://YOUR_DOMAIN`.

### List pending work

New cases and revision messages that sifra has not answered yet.

```bash
curl -sS https://YOUR_DOMAIN/api/bot/work \
  -H "Authorization: Bearer $SIFRA_API_KEY"
```

```json
{
  "work": [
    {
      "caseId": "…",
      "memberId": "…",
      "caseName": "Cole v. Northwind",
      "party": "Northwind LLC",
      "court": "S.D.N.Y.",
      "status": "SUBMITTED",
      "updatedAt": "2026-11-11T21:00:00.000Z",
      "pendingMessages": [
        {
          "id": "…",
          "body": "Draft the joint case management report.",
          "createdAt": "2026-11-11T21:00:00.000Z",
          "attachments": [
            {
              "id": "…",
              "fileName": "exhibit.pdf",
              "mimeType": "application/pdf",
              "sizeBytes": 1200,
              "downloadUrl": "https://YOUR_DOMAIN/api/bot/attachments/…?exp=…&sig=…"
            }
          ]
        }
      ]
    }
  ]
}
```

The download URL is absolute and temporary. It does not include the Blob URL or the storage key. Message text is included because sifra needs the instructions. File bytes are not included in this JSON.

### Download an attachment

Use the signed `downloadUrl`, or call the same path with the bearer token (the signature is then optional):

```bash
curl -sS -L -o exhibit.pdf \
  -H "Authorization: Bearer $SIFRA_API_KEY" \
  https://YOUR_DOMAIN/api/bot/attachments/ATTACHMENT_ID
```

### Mark a case in progress

```bash
curl -sS -X POST \
  -H "Authorization: Bearer $SIFRA_API_KEY" \
  https://YOUR_DOMAIN/api/bot/cases/CASE_ID/progress
```

Returns 409 if the member has no unanswered message. Status becomes `IN_PROGRESS`. The work item stays in the list until you post a reply.

### Post a reply and mark it ready

Multipart, for a PDF or DOCX under the platform body limit:

```bash
curl -sS -X POST \
  -H "Authorization: Bearer $SIFRA_API_KEY" \
  -F "body=Joint case management report attached." \
  -F "file=@./JCMR.docx;type=application/vnd.openxmlformats-officedocument.wordprocessingml.document" \
  https://YOUR_DOMAIN/api/bot/cases/CASE_ID/reply
```

JSON, for a small file:

```bash
curl -sS -X POST \
  -H "Authorization: Bearer $SIFRA_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"body":"Joint case management report attached.","files":[{"fileName":"JCMR.pdf","mimeType":"application/pdf","contentBase64":"JVBERi0xLjQK"}]}' \
  https://YOUR_DOMAIN/api/bot/cases/CASE_ID/reply
```

The reply is a sifra message on the thread, member messages are marked handled, status becomes `COMPLETED`, and the member’s unread flag is set.

Result files must be real PDF or DOCX (extension, declared type, and file signature are checked).

### Larger result files (Vercel Blob)

```bash
curl -sS -X POST https://YOUR_DOMAIN/api/bot/upload-grant \
  -H "Authorization: Bearer $SIFRA_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"caseId":"CASE_ID","fileName":"JCMR.pdf","mimeType":"application/pdf","sizeBytes":1048576}'
```

When Blob is configured the response is `{ "mode": "blob", "pathname": "sifra-results/…", "clientToken": "…" }`. Upload that pathname with the Vercel Blob client SDK (`access: "private"`, the returned token). Then:

```bash
curl -sS -X POST https://YOUR_DOMAIN/api/bot/cases/CASE_ID/reply \
  -H "Authorization: Bearer $SIFRA_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"body":"Draft attached.","blobFiles":[{"pathname":"sifra-results/CASE_ID/….pdf","fileName":"JCMR.pdf","mimeType":"application/pdf","sizeBytes":1048576}]}'
```

Without a Blob token the grant returns `{ "mode": "direct" }` and you use the multipart reply instead. Local development is direct.

### General chat

Members and admins each have one private thread, shown in the app as **Chat with OG sir**. The bot still uses the `sifra` role and these routes.

```bash
curl -sS https://YOUR_DOMAIN/api/bot/chats/pending \
  -H "Authorization: Bearer $SIFRA_API_KEY"
```

```json
{
  "chats": [
    {
      "userId": "…",
      "displayName": "Ada Cole",
      "messages": [
        {
          "id": "…",
          "role": "member",
          "body": "Can you explain a scheduling order?",
          "createdAt": "2026-11-11T21:00:00.000Z",
          "unanswered": true,
          "attachment": null
        }
      ]
    }
  ]
}
```

`role` is `member` or `sifra`. File bytes and storage keys are not included. An attachment, when present, has a short-lived `downloadUrl` under `/api/bot/chats/attachments/…`.

### Chat history (read-only, survives replies)

`/api/bot/chats/pending` drops a member once sifra replies. To re-read a member's messages and attachments at any time:

```bash
curl -sS -H "Authorization: Bearer $SIFRA_API_KEY" \
  "https://YOUR_DOMAIN/api/bot/chats/USER_ID/messages?limit=50"
# optional: &since=2026-11-17T00:00:00Z  &before=MESSAGE_ID (older page; use nextBefore)
curl -sS -H "Authorization: Bearer $SIFRA_API_KEY" \
  "https://YOUR_DOMAIN/api/bot/chats/recent?since=2026-11-17T00:00:00Z"
```

`messages` returns `{userId, displayName, hasMore, nextBefore, messages[]}` oldest first, each with `unanswered` and `attachments[].downloadUrl`. `recent` returns `{chats:[{userId, displayName, lastMessageAt, messageCount, unansweredCount}]}`. Neither call changes read state.

```bash
curl -sS -X POST \
  -H "Authorization: Bearer $SIFRA_API_KEY" \
  -F "body=Here is a short explanation." \
  -F "file=@./note.pdf;type=application/pdf" \
  https://YOUR_DOMAIN/api/bot/chats/USER_ID/reply
```

Up to 10 PDF or DOCX files. Repeat the multipart `file` field, or send a `files` array of base64 objects. Each item is returned in `attachments`, and the download URL works only with the bot token or a signature. A member downloads their own files from `/api/chat/files/:id`. The reply is unread until they open the chat.

### Webhook

On each new case and each later member message, if `SIFRA_WEBHOOK_URL` is set, the server POSTs:

```json
{ "event": "submission", "caseId": "…", "memberId": "…" }
```

`event` is `submission` while the case is still `SUBMITTED`, and `revision` after that. The body has those three fields only: no instructions, filenames, or file bytes. As soon as a member sends a chat message, the server POSTs `{ "event": "chat.message", "memberId": "…" }` and nothing else. If `SIFRA_WEBHOOK_SECRET` is set it is sent as `X-Sifra-Webhook-Secret`. If `SIFRA_WEBHOOK_AUTHORIZATION` is set, that exact string is sent as `Authorization`. The call is awaited and times out after 5 seconds. A failure is logged and does not fail the member’s submission or chat message.

## Security notes

- Login is rate-limited (8 failures per login ID and IP, 40 per IP, in 15 minutes). Failures use the same error whether the ID exists, the password is wrong, or the account is disabled.
- Session cookies are HTTP-only, `SameSite=Lax`, and `Secure` in production. The raw token is stored only as a SHA-256 hash. Cookie mutations also require an `Origin` matching the host and an `X-CSRF-Token` from `/api/auth/me` or the login response.
- Case, chat, and file queries include the signed-in user’s id. Another member, and the administrator, receive only their own chat and 404 for someone else’s case or file. A bot download signature does not authorize a member download.
- Blob objects are private. The browser and sifra receive app routes, not the Blob URL.
- Member uploads are checked for type and magic bytes before they are attached. Paths cannot leave `members/<that user>/` or `sifra-results/<that case>/`.

## Tests

`npm test` covers password login, setup closing after the first admin, rate limiting, CSRF, per-user case and file isolation (including an admin and a stolen upload id), the bot work list, signed download expiry, a reply that marks the case ready, a revision returning to the queue, private chat isolation and the bot chat reply, and a webhook that omits document text and does not fail the submission.
