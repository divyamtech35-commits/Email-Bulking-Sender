# MailFlow

MailFlow is a single-administrator email workspace for a business sending about 50–60 individual messages per day. The React/Vite Site uses TypeScript, Tailwind, Radix-based shadcn/ui components, Lucide and Recharts. Two Node.js Appwrite Functions handle campaign operations and scheduled delivery. Persistent records use TablesDB, the current Appwrite Databases API.

## Run locally

Use Node 24 and npm. From the project root:

```sh
npm ci
npm ci --prefix functions
npm run dev
```

Open the URL printed by Vite. An unconfigured development server provides an empty in-memory preview. Import a file, edit a message, save a draft or explore reports. Reloading clears this preview. Production builds require Appwrite authentication.

```sh
npm test
npm run build
```

## Appwrite and administrator setup

1. Create a dedicated Appwrite Cloud project with TablesDB transactions and a plan supporting one-minute scheduled functions. Free and Education plans support intervals of at least an hour. [Scheduling](https://appwrite.io/docs/products/functions/execute)
2. Before exposing the Site, create the initial administrator in **Auth → Users → Create user**. Use the client's recovery address and a password from a password manager. Save the user ID. Enable email/password sessions and disable unused authentication methods. Register the final Site hostname as a web platform. Add localhost for authenticated local development.
3. Set `APPWRITE_ENDPOINT` (regional URL ending in /v1), `APPWRITE_PROJECT_ID`, `ADMIN_ID` and `PROVISION_KEY` in a private terminal environment. Give the temporary server key users.read, project.policies.write and read/write scopes for databases, tables, columns, indexes, buckets and functions. Run `node functions/provision.mjs` and revoke the key afterward.
4. Provisioning requires exactly one existing user and sets the project's user limit to one. This prevents public account creation while the administrator exists. Every manager operation also verifies the administrator ID with Appwrite Auth. [Appwrite user limits](https://github.com/orgs/appwrite/discussions/6049)
5. The script creates the mailflow database and campaigns, jobs, recipients, templates, suppression, states, private and quota tables. Each row stores its application payload and indexed status, due time and campaign ID. Tables are server-only. The imports and attachments buckets permit only the administrator to create and read files. Bucket permissions control all file access. The client cannot overwrite queued attachments.

## Deploy from GitHub

Push the repository to the client's private GitHub repository. Connect each provisioned function to that repository and select the release branch. For both functions set the root directory to `functions`, runtime to Node 24 and build command to `npm ci --omit=dev`.

| Function         | Entry point | Execute access                     | Trigger                     |
| ---------------- | ----------- | ---------------------------------- | --------------------------- |
| campaign-manager | manager.mjs | Administrator's Appwrite user role | Authenticated SDK execution |
| email-worker     | worker.mjs  | Empty client execution ACL         | One-minute interval         |

Both functions use runtime-generated keys scoped to rows.read, rows.write and files.read. Keep function execution logging disabled to minimize retention of recipient data and OAuth codes. Use SDK execution for the manager. The worker runs independently of browser sessions. [Appwrite Functions](https://appwrite.io/docs/products/functions/develop)

Configure the following sensitive environment variables on both functions. Also set ADMIN_ID on the manager.

| Variable             | Value                                                         |
| -------------------- | ------------------------------------------------------------- |
| GOOGLE_CLIENT_ID     | Web application OAuth client ID                               |
| GOOGLE_CLIENT_SECRET | OAuth client secret                                           |
| OAUTH_REDIRECT_URL   | Exact HTTPS root URL of the Site including the trailing slash |
| TOKEN_KEY            | A cryptographically random 32-byte key encoded in base64      |

Generate TOKEN_KEY in a private terminal with `openssl rand -base64 32`. Store the same key on both functions and keep a secure backup. To rotate it, disconnect Gmail, deploy both functions with the replacement and reconnect. Appwrite injects its endpoint and project ID at execution time.

In Appwrite Sites connect the repository at its root. Select React/Vite, install with `npm ci`, build with `npm run build` and publish `dist`. Set the public Vite values in .env.example before building. Use HTTPS and register the precise hostname with Appwrite. A custom API domain under the same registrable domain as the Site avoids third-party session cookie restrictions. [Sites deployment](https://appwrite.io/docs/products/sites/quick-start/react)

## Google Cloud and OAuth

1. Enable the Gmail API in the client's Google Cloud project. Configure Google Auth Platform branding, contact details, authorized domain, audience and data access. Choose Internal for an eligible Workspace organization or External for other accounts.
2. Create a Web application OAuth client. Register the exact OAUTH_REDIRECT_URL as an authorized redirect URI. The Site forwards the returned code using the administrator's session. The manager consumes a ten-minute, single-use state bound to the administrator, verifies the ID token and encrypts the offline refresh token with AES-256-GCM.
3. Request openid and email to identify the sender and gmail.send to submit messages. Add the sender as a test user when an external consent screen is in Testing. Testing refresh tokens for these scopes generally expire after seven days. A Workspace administrator may need to approve the app. For an external production release, publish the consent screen and complete Google's sensitive-scope verification where applicable. Prepare the verified domain, privacy policy and scope justification. [Gmail scopes](https://developers.google.com/workspace/gmail/api/auth/scopes) · [Token expiration](https://developers.google.com/identity/protocols/oauth2#expiration)
4. Sign in and use **Settings → Connect Gmail**. Confirm the connected address and send a test. The server refreshes access tokens and submits separate MIME messages with plain-text and HTML parts. Disconnect revokes authorization. Revoked credentials require reconnection. [OAuth web-server flow](https://developers.google.com/identity/protocols/oauth2/web-server) · [Gmail submission](https://developers.google.com/workspace/gmail/api/guides/sending)

## Import and delivery semantics

The first worksheet or CSV header defines available fields. Imports support 2,000 recipients, 40 columns and a 2 MB file. Review the mapping and invalid records, then confirm the basis for contact. Server validation rechecks the file, existing recipients and suppression list. Stable address-derived IDs protect concurrent imports.

Each campaign supports up to 90 recipients so enqueue and cancellation fit a 100-operation transaction budget. Starting or scheduling freezes content, references immutable attachments and snapshots recipient fields. Each campaign-recipient pair has a deterministic job ID. Duplicating a campaign creates a new draft.

The worker claims jobs transactionally, prepares MIME, rechecks campaign and suppression state, and reserves quota and sender spacing before dispatch. Quota counts dispatch reservations including tests and uncertain outcomes. The default is 60 per sender per day in Asia/Kolkata, with at least 60 seconds between messages. Gmail's own limits continue to apply. [Appwrite transactions](https://appwrite.io/docs/products/databases/transactions)

An expired lease before dispatch can be reclaimed. An ambiguous transport failure or expired lease after dispatch enters **Unknown Delivery State**. Check the sender's Sent folder before initiating any follow-up. Pause and cancel prevent future dispatches. An in-flight request can finish. **Sent** means Gmail accepted the submission.

## Live acceptance checks

Use a staging Appwrite project, a test sender and a recipient mailbox controlled by the client. Verify login, password recovery, unauthorized request rejection, private uploads, OAuth connect/disconnect and one message with an attachment. Trigger overlapping workers against a single job. Confirm one Gmail message, its recipient and personalized content, the message ID, quota reservation and campaign progress. Check pause, resume, cancellation and the quota boundary before activating production.

Local tests use an in-memory transactional adapter and simulated Gmail transport. Cloud permissions, provider behavior and delivery require a deployed project and access to the test mailbox.
