// node comparar.js <before-counts.json> <after-counts.json> <worse-out.txt>
const fs = require("fs");
const [antes, depois, saida] = process.argv.slice(2);
const a = JSON.parse(fs.readFileSync(antes, "utf8"));
const d = JSON.parse(fs.readFileSync(depois, "utf8"));
let melhor = 0, igual = 0, zerou = 0, sa = 0, sd = 0;
const pior = [];
for (const f of Object.keys(d)) {
  const x = a[f] ?? 0, y = d[f];
  sa += x; sd += y;
  if (y === 0) zerou++;
  if (y < x) melhor++; else if (y > x) pior.push(f); else igual++;
}
fs.writeFileSync(saida, pior.join("\n") + (pior.length ? "\n" : ""));
console.log({ files: Object.keys(d).length, melhor, igual, pior: pior.length, zerou, antes: sa, depois: sd });
