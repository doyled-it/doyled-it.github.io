// Usage: node scripts/publish-words.mjs <srcDir> <destDir>
// Copies published post folders from the words repo into the site.
// Exit 2: some posts were held back, and everything else was applied.
import path from "node:path";
import { publishWords } from "../lib/words.mjs";

const [src, dest] = process.argv.slice(2);
if (!src || !dest) {
  console.error("usage: publish-words.mjs <srcDir> <destDir>");
  process.exit(1);
}
const { published, removed, problems } = await publishWords(path.resolve(src), path.resolve(dest));
console.log(`published: ${published.join(", ")}`);
console.log(`removed: ${removed.join(", ")}`);
if (problems.length) {
  console.error(`held back (the site keeps what it had for these):\n${problems.join("\n")}`);
  process.exitCode = 2;
}
