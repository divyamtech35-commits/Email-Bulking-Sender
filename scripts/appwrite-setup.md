# Create MailFlow resources in Appwrite

The setup script creates a shared TablesDB database, tables, columns, indexes and one attachment bucket. It does not migrate MySQL data or switch the running application to Appwrite.

## Windows PowerShell

From the project root:

```powershell
npm ci --prefix functions
Copy-Item .env.appwrite.example .env.appwrite
notepad .env.appwrite
```

Enter the endpoint and project ID from your Appwrite project, plus a server API key created in the project console. Keep the file on your machine and do not commit or share it. The key needs access to create and read database resources, tables, columns, indexes and buckets.

Run

```powershell
node --env-file=.env.appwrite .\functions\setup-appwrite.mjs
```

The script creates `mailflow`, nine tables and `mailflow_attachments` by default. It waits for columns and indexes to become available. If interrupted, rerun it to create missing resources. Existing resources are left unchanged. Existing column definitions and indexes are not reconciled, so use a fresh database ID if you already have a different schema.

## Resources

- recipients, campaigns and templates hold workspace content.
- email_jobs holds the queue and completed email history.
- settings and daily_quotas hold configuration and sending counts.
- sender_accounts holds sender metadata.
- users and sessions are for the existing custom administrator login design.
- mailflow_attachments accepts PDF, DOCX, XLSX, JPG, JPEG, PNG and CSV files up to 5 MiB each.

Check the resources in Appwrite Console under Databases and Storage. No sample records or administrator account are created.

## Next step

The current MailFlow backend still uses MySQL. A separate integration and data migration are required to read and write these Appwrite resources, store attachments, process the queue and retain history for 45 days. The setup script only provisions resources.
