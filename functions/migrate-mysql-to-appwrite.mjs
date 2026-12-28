import { connectDatabase } from "./db/connection.mjs";
import { store } from "./models/workspace.mjs";
import { connectAppwrite } from "./models/appwrite-workspace.mjs";

if (!process.argv.includes("--apply")) {
  console.log("No data changed. Stop the old server and pass --apply to copy MySQL data.");
  process.exit(0);
}
const target = connectAppwrite();
await target.initialize();
const pool = connectDatabase();
try {
  const source = store(pool);
  const [files] = await pool.execute("SELECT id,name FROM files ORDER BY id");
  let copied = 0, skipped = 0;
  for (const file of files) {
    try {
      await target.storage.getFile({ fileId: file.id });
      skipped++;
      continue;
    } catch (error) { if (error.code !== 404) throw error; }
    const content = Buffer.from(await source.storage.getFileDownload({ fileId: file.id }));
    await target.storage.upload(file.name, content, file.id);
    copied++;
  }
  for (const type of ["users", "recipients", "campaigns", "templates", "jobs", "private", "quota"]) {
    for (const row of await source.list(type)) {
      if (await target.get(type, row.id)) { skipped++; continue; }
      await target.create(type, row.id, row);
      copied++;
    }
  }
  console.log("Copy complete. Copied:", copied, "Existing resources skipped:", skipped);
  console.log("Sessions and password-reset links are intentionally not copied. Sign in again.");
} finally {
  await pool.end();
}
