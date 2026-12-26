import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const input = path.join(root, "apps/web/public");
const output = path.join(root, "artifacts/showcase-shell");
const manifest = await readFile(path.join(root, "docs/showcase-media.sha256"), "utf8");
const entries = manifest.trim().split(/\r?\n/).map(line => {
  const match = /^([a-f0-9]{64})  ((?:isdal-v2|tylenol-v3|radium-v1)\/(?:\d+\.jpg|film\.(?:mp4|vtt)))$/.exec(line);
  if (!match) throw new Error("Invalid approved showcase media entry");
  return { digest: match[1], file: match[2] };
});
if (entries.length !== 41 || new Set(entries.map(entry => entry.file)).size !== 41) {
  throw new Error("The approved showcase requires exactly 41 distinct media files.");
}
for (const { digest, file } of entries) {
  const bytes = await readFile(path.join(input, file)).catch(() => {
    throw new Error(`Missing showcase media: ${file}. Extract the approved case directories from the portable showcase release into apps/web/public.`);
  });
  if (createHash("sha256").update(bytes).digest("hex") !== digest) {
    throw new Error(`Showcase media hash mismatch: ${file}`);
  }
  const target = path.join(output, file);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, bytes);
}
console.log("Copied 41 approved, hash-verified showcase files.");
