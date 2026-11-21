// node sh-strings.js extract <kitDir> <outDir>  |  apply <kitDir> <outDir> [--write]
// Double-quoted bash strings with Portuguese, outside t "..." calls and comments.
const fs = require("fs"), p = require("path");
const [modo, kit, dir, flag] = process.argv.slice(2);
const PULAR = new Set(["_i18n.sh", "test-validators.sh"]);
const arquivos = fs.readdirSync(kit).filter((f) => f.endsWith(".sh") && !PULAR.has(f) && fs.statSync(p.join(kit, f)).isFile());
const PT = /[ãõçáéíóúâêôÃÕÇÁÉÍÓÚÂÊÔ]|\b(não|você|para|com|seu|sua|está|são|uma|ainda|depois|antes|nada|nenhum|quando|onde|como|rode|confira|falta|faltou)\b/i;
const EN = /\b(the|you|your|is|are|this|with|and|to|of|it|for|not)\b/gi;
// a double-quoted string on one line: "...", allowing \" inside
const RE = /"((?:[^"\\]|\\.)*)"/g;
function candidatos(linha) {
  const out = [];
  if (/^\s*#/.test(linha)) return out;
  let m;
  RE.lastIndex = 0;
  while ((m = RE.exec(linha))) {
    const s = m[1];
    const antes = linha.slice(0, m.index);
    if (/\bt\s*$/.test(antes) || /\$\(t\s*$/.test(antes)) continue; // t "..." — table handles it
    if (!PT.test(s)) continue;
    if ((s.match(EN) || []).length >= 2) continue;
    if (s.replace(/\$\{?[\w@#?]+\}?|\$\([^)]*\)/g, "").trim().split(/\s+/).length < 2) continue;
    out.push(s);
  }
  return out;
}
const toks = (s) => (s.match(/\$\{?[\w#@?]+|\$\([a-z_]+/gi) || []).sort().join("|");
if (modo === "extract") {
  const uni = new Map();
  for (const f of arquivos) {
    fs.readFileSync(p.join(kit, f), "utf8").split("\n").forEach((l, i) => {
      for (const s of candidatos(l)) if (!uni.has(s)) uni.set(s, `${f}:${i + 1}`);
    });
  }
  fs.mkdirSync(dir, { recursive: true });
  const lista = [...uni.keys()];
  fs.writeFileSync(p.join(dir, "strings.json"), JSON.stringify(lista, null, 1));
  const N = 120;
  for (let a = 0; a < lista.length; a += N)
    fs.writeFileSync(p.join(dir, "lote-" + String(a / N).padStart(3, "0") + ".txt"),
      lista.slice(a, a + N).map((s, j) => `${a + j}\t${uni.get(s)}\t${s}`).join("\n") + "\n");
  console.log({ strings: lista.length, lotes: Math.ceil(lista.length / N) });
} else if (modo === "apply") {
  const lista = JSON.parse(fs.readFileSync(p.join(dir, "strings.json"), "utf8"));
  const m = {};
  for (const f of fs.readdirSync(dir).filter((f) => /^trad-/.test(f))) Object.assign(m, JSON.parse(fs.readFileSync(p.join(dir, f), "utf8")));
  const mapa = new Map();
  const ruins = [];
  for (const [i, en] of Object.entries(m)) {
    const pt = lista[i];
    if (toks(pt) !== toks(en)) { ruins.push(`${i}: tokens differ`); continue; }
    mapa.set(pt, en);
  }
  let trocas = 0;
  for (const f of arquivos) {
    const caminho = p.join(kit, f);
    const linhas = fs.readFileSync(caminho, "utf8").split("\n");
    let mudou = false;
    for (let i = 0; i < linhas.length; i++) {
      if (/^\s*#/.test(linhas[i])) continue;
      for (const s of candidatos(linhas[i])) {
        if (!mapa.has(s)) continue;
        linhas[i] = linhas[i].split('"' + s + '"').join('"' + mapa.get(s) + '"');
        trocas++; mudou = true;
      }
    }
    if (mudou && flag === "--write") fs.writeFileSync(caminho, linhas.join("\n"));
  }
  console.log({ traduzidas: mapa.size, trocas, problemas: ruins });
}
