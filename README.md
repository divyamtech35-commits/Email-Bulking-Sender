# MailFlow

MailFlow is a React application with a Node.js 24 backend and MySQL 8.0 or newer. It imports CSV and XLSX recipients, manages private attachments, schedules Gmail campaigns, and tracks submission results. The service starts work asynchronously after a campaign is queued and checks for due jobs every 15 seconds. Queue records survive a service restart.

## Set up MySQL

Create a database using a MySQL administrator. Use a generated password for the database service account.

```sql
CREATE DATABASE mailflow CHARACTER SET utf8mb4;
CREATE USER 'mailflow'@'127.0.0.1' IDENTIFIED BY 'REPLACE_WITH_A_STRONG_PASSWORD';
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE ON mailflow.* TO 'mailflow'@'127.0.0.1';
```

Install dependencies and copy the backend environment template in PowerShell.

```powershell
npm ci
npm ci --prefix functions
Copy-Item .env.server.example .env.server
```

Edit .env.server with the database URL and initial admin email. URL-encode special characters in the database password. Keep the file private. For remote MySQL, set MYSQL_TLS=true and set MYSQL_TLS_CA_FILE if your provider supplies a CA bundle. For local MySQL using caching_sha2_password without TLS, set MYSQL_SERVER_PUBLIC_KEY_FILE to the trusted server public_key.pem. On a default Windows MySQL80 installation it is under C:/ProgramData/MySQL/MySQL Server 8.0/Data/. If that directory is restricted, copy only the public key to a readable location using an administrator account. [MySQL authentication](https://dev.mysql.com/doc/refman/8.0/en/caching-sha2-pluggable-authentication.html)

Bootstrap the schema and administrator in PowerShell 7.

```powershell
$env:ADMIN_PASSWORD = Read-Host 'Enter the initial administrator password' -MaskInput
node --env-file=.env.server functions/provision.mjs
Remove-Item Env:ADMIN_PASSWORD
```

Use a password of at least 12 characters. To intentionally reset it, pass --reset-admin to the provisioning command. Changing the administrator password invalidates existing sessions. After initialization, the runtime database user only needs SELECT, INSERT, UPDATE and DELETE.

## Run locally

Start the backend with `node --env-file=.env.server functions/server.mjs`. In a second terminal, run `npm run dev`. Open the URL that matches PUBLIC_ORIGIN exactly. The Vite proxy passes requests to the backend at port 3000. VITE_LOCAL_PREVIEW=true in .env enables an optional in-memory UI preview.

## Gmail SMTP and password recovery

MailFlow sends through Nodemailer over TLS at smtp.gmail.com:465. Enable 2-Step Verification and create a [Google App Password](https://myaccount.google.com/apppasswords). Use a Gmail or Google Workspace account that supports App Passwords. [Google App Password help](https://support.google.com/accounts/answer/185833)

MailFlow encrypts the App Password using TOKEN_KEY in .env.server. If you are setting this key for the first time, generate it with `node -p "require('crypto').randomBytes(32).toString('base64')"` and keep it private. Keep the same key across restarts.

In MailFlow, open **Settings > Connect Gmail** and enter your Gmail address and App Password. MailFlow verifies authentication before saving the sender. If you previously connected via OAuth, reconnect using the same address to resume its queued campaigns. Use **Create Campaign > Send test** to queue a message for an inbox you control and check **Email History** for its status.

Configure SMTP_URL and RESET_FROM if you also want emailed password-reset links. Initial admin creation and CLI recovery use the provisioning script.

## Backend structure

Email History keeps completed delivery records for 45 days. The worker checks for expired records at startup and hourly, removing sent, failed, skipped, and cancelled jobs in batches while preserving campaign totals. Pending and unresolved delivery records remain available.

`functions/models` owns database records, `functions/controllers` handles authentication and workspace actions, and `functions/views` serves the built React interface. `functions/routes` maps requests to controllers, `functions/services` contains campaign, Gmail, and import logic, `functions/workers` processes the queue, and `functions/db` contains the connection and schema.

## Deploy

Build with `npm run build`. Run the Node service from the repository root with `node --env-file=.env.server functions/server.mjs`. Use a supervised Node process with HTTPS through a reverse proxy. Set PUBLIC_ORIGIN to the exact browser origin so Secure cookies and origin checks work. Set HOST for the hosting environment and keep database credentials and TOKEN_KEY on the server.

Back up the MySQL database, which includes uploaded files. The schema starts empty. Export and retain any earlier workspace data before switching. Setup does not transfer existing records, sessions or files.

Run `npm test` for local checks. Before sending a live campaign, verify sign-in, an Excel import, attachments, Gmail SMTP authentication, and delivery of one test email.
