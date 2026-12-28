import { connectAppwrite } from "./models/appwrite-workspace.mjs";
import { runWorker } from "./workers/email.mjs";

const s = connectAppwrite();
await s.initialize();
const result = await runWorker(s);
console.log("Queue pass completed. Processed:", result.processed);
