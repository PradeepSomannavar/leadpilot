// node i18n-sh.js extract <_i18n.sh> <outDir>   -> chaves.json + lote-NNN.txt
// Parses the bash associative array `declare -A _ES=( ["pt"]="es" ... )`.
const fs = require("fs"), p = require("path");
const [modo, arq, dir] = process.argv.slice(2);
const src = fs.readFileSync(arq, "utf8");
const ini = src.indexOf("declare -A _ES=(");
let i = src.indexOf("(", ini) + 1;
function lerAspas() {
  // at src[i] === '"'
  let out = "";
  i++;
  while (i < src.length) {
    const c = src[i];
    if (c === "\\" && /["\\$`\n]/.test(src[i + 1])) { if (src[i + 1] !== "\n") out += src[i + 1]; i += 2; continue; }
    if (c === '"') { i++; return out; }
    out += c; i++;
  }
  throw new Error("unterminated");
}
const pares = [];
while (i < src.length) {
  while (/\s/.test(src[i])) i++;
  if (src[i] === ")") break;
  if (src[i] === "#") { i = src.indexOf("\n", i) + 1; continue; }
  if (src[i] !== "[") throw new Error("unexpected at " + src.slice(i, i + 40));
  i++;
  const k = lerAspas();
  if (src[i] !== "]" || src[i + 1] !== "=") throw new Error("bad entry near " + k.slice(0, 40));
  i += 2;
  const v = lerAspas();
  pares.push([k, v]);
}
if (modo === "extract") {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(p.join(dir, "chaves.json"), JSON.stringify(pares.map(([k]) => k), null, 1));
  const esc = (s) => s.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/\t/g, "\\t");
  const N = 110;
  for (let a = 0; a < pares.length; a += N)
    fs.writeFileSync(p.join(dir, "lote-" + String(a / N).padStart(3, "0") + ".txt"),
      pares.slice(a, a + N).map(([k], j) => a + j + "\t" + esc(k)).join("\n") + "\n");
  console.log({ entradas: pares.length, lotes: Math.ceil(pares.length / N), fimDaTabela: i });
}
