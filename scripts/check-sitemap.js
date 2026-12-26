// Fails if the generated sitemap is empty or incomplete. next-sitemap reports
// success even when it finds no pages, which leaves an empty sitemap.xml.
const fs = require("fs");
const path = require("path");
const { URL } = require("url");

const publicDir = path.join(__dirname, "../public");

function fail(message) {
  console.error(`❌ Sitemap check failed: ${message}`);
  console.error("Do not commit the files in public/. Fix the build, then run build:sitemap again.");
  process.exit(1);
}

function readLocs(file) {
  const filePath = path.join(publicDir, file);
  if (!fs.existsSync(filePath)) fail(`public/${file} does not exist`);
  const locs = [...fs.readFileSync(filePath, "utf8").matchAll(/<loc>(.*?)<\/loc>/g)];
  if (locs.length === 0) fail(`public/${file} has no entries`);
  return locs.map((match) => match[1]);
}

let total = 0;
for (const loc of readLocs("sitemap.xml")) {
  total += readLocs(path.basename(new URL(loc).pathname)).length;
}
console.log(`✅ Sitemap check passed: ${total} URLs`);
