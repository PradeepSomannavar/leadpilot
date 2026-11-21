// node contagem.js out.json a.json b.json ...  -> {file: failedCount} (suite error = 999)
const fs = require("fs");
const [out, ...ins] = process.argv.slice(2);
const r = {};
for (const i of ins) {
  const j = JSON.parse(fs.readFileSync(i, "utf8"));
  for (const f of j.testResults) {
    const a = f.name.replace(/^.*?DeskcommCRM[\\/]/, "").replace(/\\/g, "/");
    const n = f.assertionResults.filter((x) => x.status === "failed").length;
    r[a] = f.status === "failed" && n === 0 ? 999 : n;
  }
}
fs.writeFileSync(out, JSON.stringify(r, null, 1));
const v = Object.values(r);
console.log(
  "files", v.length,
  "failingFiles", v.filter((x) => x > 0).length,
  "failedTests", v.filter((x) => x < 999).reduce((a, b) => a + b, 0),
  "suiteErrors", v.filter((x) => x === 999).length,
);
