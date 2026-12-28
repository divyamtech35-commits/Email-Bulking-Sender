# MailFlow

React, Node.js MVC, Appwrite TablesDB and Appwrite Storage. Gmail SMTP uses Nodemailer. The existing MySQL adapter remains available for importing old data.

## Prepare Appwrite

From PowerShell in the project root

```powershell
npm ci
npm ci --prefix functions
if (!(Test-Path .env.appwrite)) { Copy-Item .env.appwrite.example .env.appwrite }
notepad .env.appwrite
```

Fill in your Appwrite endpoint, project ID and server API key. Keep this file private. Use the same database and bucket IDs you created earlier.

Run the setup again to add the migration columns and workspace state table. Existing resources are retained.

```powershell
node --env-file=.env.appwrite functions/setup-appwrite.mjs
```

## Existing MySQL data

Back up MySQL and stop the old MailFlow server before copying. Keep the existing TOKEN_KEY when moving the Gmail connection. The copy skips rows and files already present in Appwrite and does not copy sessions or reset links.

```powershell
node --env-file=.env.server --env-file=.env.appwrite functions/migrate-mysql-to-appwrite.mjs --apply
```

Review the output and verify recipients, campaigns and attachments before retiring MySQL. The copy does not overwrite existing Appwrite rows. If you start with a new workspace, skip this step and create the administrator instead.

## New administrator

Set ADMIN_EMAIL and ADMIN_NAME in .env.server. In PowerShell 7

```powershell
$env:ADMIN_PASSWORD = Read-Host 'Enter administrator password' -MaskInput
node --env-file=.env.server --env-file=.env.appwrite functions/provision.mjs
Remove-Item Env:ADMIN_PASSWORD
```

Use at least 12 characters. An administrator copied from MySQL can sign in with the existing password.

## Run locally

Keep TOKEN_KEY, PUBLIC_ORIGIN and optional SMTP_URL and RESET_FROM in .env.server. For Vite development set PUBLIC_ORIGIN to http://localhost:5173 and use the same address in the browser.

```powershell
node --env-file=.env.server --env-file=.env.appwrite functions/server.mjs
```

In another terminal run `npm run dev`. The local server processes the queue automatically unless EXTERNAL_WORKER=true. To run one queue pass manually

```powershell
node --env-file=.env.server --env-file=.env.appwrite functions/worker.mjs
```

## Cloud Run

Build the included Dockerfile. Run the web service with PUBLIC_ORIGIN set to its HTTPS URL and the Appwrite and MailFlow environment values supplied to the service. The image defaults to EXTERNAL_WORKER=true.

Run a separate Cloud Run Job from the same image with the command `node functions/worker.mjs` and the same Appwrite and MailFlow values. Schedule the job periodically using Cloud Scheduler, for example once per minute. A job performs one queue pass and exits. Verify the job runs after closing the browser.

Cloud Run and Appwrite have usage limits and may incur charges. The local timer cannot reliably run on a scaled-to-zero Cloud Run service.

## Data and retention

The Appwrite adapter stores full records in payload_json and projects fields used for queries into typed columns. Transactions coordinate queue updates. Completed email history is pruned after 45 days, with campaign totals retained. Unknown delivery states remain for review.

## Verification

Run `npm test` and `npm run build`. Test sign-in, a recipient import, an attachment and one test email against your Appwrite project before production use. Local tests do not verify live Appwrite transactions or Gmail delivery.
