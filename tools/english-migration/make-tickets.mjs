#!/usr/bin/env node
/**
 * Split the Wave 1 work into balanced, NON-OVERLAPPING scopes so parallel agents never edit the same file.
 *   node tools/english-migration/scan.mjs comments && node tools/english-migration/scan.mjs local-identifiers \
 *     && node tools/english-migration/scan.mjs text && node tools/english-migration/make-tickets.mjs
 * Writes docs/english-migration/tickets/scope/W1-Cnn.txt (code) and W1-Dnn.txt (docs), one exact file per line,
 * and prints a summary used to write the ticket index. Re-running overwrites the scope files.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..");
const SCOPE = join(ROOT, "docs/english-migration/tickets/scope");
mkdirSync(SCOPE, { recursive: true });
const CODE_TARGET = Number(process.env.CODE_TARGET ?? 600_000);
const DOC_TARGET = Number(process.env.DOC_TARGET ?? 700_000);

// ── code weights: comment chars + 40 per local Portuguese identifier
const w = new Map();
for (const c of JSON.parse(readFileSync(join(HERE, "node_modules/.cache/out/comments.json"), "utf8"))) w.set(c.file, (w.get(c.file) ?? 0) + c.text.length);
for (const d of JSON.parse(readFileSync(join(HERE, "node_modules/.cache/out/local-identifiers.json"), "utf8"))) w.set(d.file, (w.get(d.file) ?? 0) + 40);

// ── doc weights: size of Markdown files that contain Portuguese lines (doctrine files go to a later wave)
const LATER = new Set(["CLAUDE.md", "AGENTS.md", "CHANGELOG.md"]);
const docW = new Map();
for (const t of JSON.parse(readFileSync(join(HERE, "node_modules/.cache/out/text.json"), "utf8"))) {
  if (!/\.(md|mdx)$/.test(t.file) || LATER.has(t.file) || t.file.startsWith(".claude/skills/")) continue; // .claude/skills is a generated mirror
  if (!docW.has(t.file)) docW.set(t.file, statSync(join(ROOT, t.file)).size);
}

function pack(weights, target) {
  // tree split: a directory that fits becomes one unit; bigger ones recurse; loose files chunk alphabetically
  const files = [...weights.keys()].sort();
  const units = [];
  const walk = (prefix, list) => {
    const total = list.reduce((a, f) => a + weights.get(f), 0);
    if (total <= target || !list.length) { if (list.length) units.push({ prefix, files: list, weight: total }); return; }
    const sub = new Map(), loose = [];
    for (const f of list) {
      const rest = f.slice(prefix.length);
      const i = rest.indexOf("/");
      if (i < 0) loose.push(f);
      else { const k = prefix + rest.slice(0, i + 1); if (!sub.has(k)) sub.set(k, []); sub.get(k).push(f); }
    }
    if (sub.size === 1 && !loose.length) { const [k, l] = [...sub][0]; return walk(k, l); }
    for (const [k, l] of sub) walk(k, l);
    let chunk = [], cw = 0;
    for (const f of loose) {
      if (cw + weights.get(f) > target && chunk.length) { units.push({ prefix, files: chunk, weight: cw }); chunk = []; cw = 0; }
      chunk.push(f); cw += weights.get(f);
    }
    if (chunk.length) units.push({ prefix, files: chunk, weight: cw });
  };
  walk("", files);
  // greedy pack neighbouring units (path order keeps related code together)
  const tickets = [];
  let cur = null;
  for (const u of units) {
    if (!cur || cur.weight + u.weight > target) { cur = { units: [], files: [], weight: 0 }; tickets.push(cur); }
    cur.units.push(u.prefix || "(root)"); cur.files.push(...u.files); cur.weight += u.weight;
  }
  return tickets;
}

function write(kind, tickets) {
  const out = [];
  tickets.forEach((t, i) => {
    const id = `W1-${kind}${String(i + 1).padStart(2, "0")}`;
    const areas = [...new Set(t.units)];
    writeFileSync(join(SCOPE, `${id}.txt`), `# ${id} — exact files owned by this ticket (do not edit other files)\n# areas: ${areas.join(", ")}\n${t.files.join("\n")}\n`);
    out.push({ id, files: t.files.length, kchars: Math.round(t.weight / 1000), areas: areas.slice(0, 6).join(", ") + (areas.length > 6 ? ` +${areas.length - 6}` : "") });
  });
  return out;
}

const code = write("C", pack(w, CODE_TARGET));
const docs = write("D", pack(docW, DOC_TARGET));
const head = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
writeFileSync(join(SCOPE, "_summary.json"), JSON.stringify({ generatedAt: head, code, docs }, null, 1));
console.log({ codeTickets: code.length, docTickets: docs.length });
for (const t of [...code, ...docs]) console.log(`${t.id}\t${t.files}\t${t.kchars}k\t${t.areas}`);
