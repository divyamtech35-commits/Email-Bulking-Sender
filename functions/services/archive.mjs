import yauzl from "yauzl";
import { check } from "../models/workspace.mjs";
// Bound inflated bytes before handing any Office XML to ExcelJS.
export async function inspectArchive(buffer) {
  const zip = await new Promise((resolve, reject) =>
    yauzl.fromBuffer(buffer, { lazyEntries: true }, (e, z) =>
      e ? reject(e) : resolve(z),
    ),
  );
  try {
    check(zip.entryCount <= 1024, "Workbook contains too many entries.");
    await new Promise((resolve, reject) => {
      let bytes = 0;
      zip.on("error", reject);
      zip.on("end", resolve);
      zip.on("entry", (entry) => {
        if (entry.uncompressedSize + bytes > 32 * 1024 ** 2) {
          reject(Error("Workbook exceeds the expanded size limit."));
          return;
        }
        zip.openReadStream(entry, (err, stream) => {
          if (err) {
            reject(err);
            return;
          }
          stream.on("error", reject);
          stream.on("data", (chunk) => {
            bytes += chunk.length;
            if (bytes > 32 * 1024 ** 2)
              stream.destroy(Error("Expanded workbook is too large."));
          });
          stream.on("end", () => zip.readEntry());
        });
      });
      zip.readEntry();
    });
  } finally {
    zip.close();
  }
}
