#!/usr/bin/env node
/**
 * Bulk Portuguese→English translation through the Claude Message Batches API (50% price).
 * Needs ANTHROPIC_API_KEY in the environment (never commit it).
 *
 *   node translate.mjs prepare  <job> --strings out/comments.json   # unique `text` values of a scan.mjs report
 *   node translate.mjs prepare  <job> --files  <list.txt>           # whole files (Markdown etc.), chunked by paragraph
 *   node translate.mjs estimate <job> [--model m]                   # token + dollar estimate (countTokens on a sample when a key exists)
 *   node translate.mjs submit   <job> [--model m] [--sample N]      # create batch(es); --sample sends only N requests (quality check)
 *   node translate.mjs status   <job>
 *   node translate.mjs collect  <job>                               # -> out/<job>-trad.json { original: english }, out/<job>-failed.json
 *   node translate.mjs show     <job> [N]                           # print N translated pairs for review
 *
 * State lives in tools/english-migration/node_modules/.cache/out/ (gitignored). Re-running submit only sends requests that are
 * not yet translated, so failed/expired ones are retried by running submit + collect again.
 */
import Anthropic from "@anthropic-ai/sdk";
import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..");
// under node_modules: guard tests that scan the whole disk skip it (out/ inside the repo broke namespace-das-imagens)
const OUT = join(HERE, "node_modules/.cache/out");
mkdirSync(OUT, { recursive: true });
const [cmd, job, ...rest] = process.argv.slice(2);
const opt = (name, dflt) => { const i = rest.indexOf(name); return i >= 0 ? rest[i + 1] : dflt; };
const MODEL = opt("--model", "claude-opus-5-5");
const EFFORT = opt("--effort", "low");
// $ per 1M tokens, standard price; the Batch API bills 50% of this.
const PRICE = { "claude-opus-5-5": [4, 20], "claude-sonnet-5-5": [2, 10], "claude-haiku-5-5": [0.1, 0.5] };
const MAX_CHARS = 7000, MAX_ITEMS = 40;

const P = (name) => join(OUT, `${job}-${name}.json`);
const load = (name, d) => (existsSync(P(name)) ? JSON.parse(readFileSync(P(name), "utf8")) : d);
const save = (name, v) => writeFileSync(P(name), JSON.stringify(v, null, 1));
const key = (s) => createHash("sha1").update(s).digest("hex").slice(0, 12);

const GLOSSARY = `funil→pipeline, etapa→stage, negócio→deal, contato→contact, lead→lead, roteador→router,
cobrança→billing, ouvidoria→ombudsman, cadência→cadence, demanda→request, atendimento→customer service,
atendente→agent (human), organização→organization, conexão/canal→connection/channel, agente→agent (AI),
follow-up→follow-up, handoff/passagem→handoff, gatilho→trigger, régua→dunning schedule, plano→plan,
assinatura→subscription, marca própria→white-label, instalação→installation, painel→dashboard,
caixa de entrada→inbox, tarefa→task, agenda→calendar, compromisso→appointment, base de conhecimento→knowledge base`;

const SYSTEM_STRINGS = `You translate Brazilian Portuguese text found in the source code of a CRM product (TypeScript, SQL, shell)
into natural, concise technical English. Each item is one code comment or one text fragment.

Rules:
- Return every item, same "k", with "t" = the full English version of the item.
- Keep the exact layout: comment delimiters (//, /*, /**, */, leading " * ", #, --), line breaks, indentation,
  blank lines and trailing spaces. Same number of lines as the original whenever possible.
- Do not translate or alter code: identifiers, function/variable names, file paths, URLs, env var names, SQL,
  JSON keys, CLI commands, regexes, issue/PR numbers (#123), dates, numbers, versions.
- Keep Brazilian legal/proper names as they are: CPF, CNPJ, LGPD, PIX, CEP, Asaas, Nuvemshop, WAHA, BrasilAPI, NOWEB.
- When the comment quotes Portuguese text that a user would type or see (WhatsApp phrases, examples of customer
  messages), translate it too unless it is clearly matched by code (e.g. a keyword list) — then keep it.
- If an item is already English, return it unchanged. Never add explanations or notes.
- Terminology: ${GLOSSARY}`;

const SYSTEM_FILES = `You translate Brazilian Portuguese documentation of a CRM product into natural, concise technical English.
Return the whole chunk translated, preserving Markdown structure exactly: headings, lists, tables, links, front matter
keys, HTML tags, blank lines. Do not translate code blocks, inline code, identifiers, file paths, URLs, env var names,
commands or issue numbers. Keep CPF, CNPJ, LGPD, PIX, CEP, Asaas, Nuvemshop, WAHA, BrasilAPI, NOWEB as they are.
Never add notes. Terminology: ${GLOSSARY}`;

const SCHEMA = {
  type: "object",
  properties: { items: { type: "array", items: { type: "object", properties: { k: { type: "string" }, t: { type: "string" } }, required: ["k", "t"], additionalProperties: false } } },
  required: ["items"],
  additionalProperties: false,
};

function prepare() {
  const strings = opt("--strings"), files = opt("--files");
  const units = []; // { k, text, file? , part? }
  if (strings) {
    const data = JSON.parse(readFileSync(join(HERE, strings), "utf8"));
    const uniq = [...new Set(data.map((x) => x.text))];
    for (const t of uniq) units.push({ k: key(t), text: t });
  } else if (files) {
    for (const f of readFileSync(files, "utf8").split(/\r?\n/).filter(Boolean)) {
      const src = readFileSync(join(ROOT, f), "utf8");
      const parts = [];
      let cur = "";
      for (const para of src.split(/(?<=\n\n)/)) {
        if (cur.length + para.length > MAX_CHARS && cur) { parts.push(cur); cur = ""; }
        cur += para;
      }
      if (cur) parts.push(cur);
      parts.forEach((text, i) => units.push({ k: key(f + "#" + i), text, file: f, part: i }));
    }
  } else throw new Error("prepare needs --strings <scan.json> or --files <list.txt>");
  // group into requests
  const requests = [];
  let group = [], size = 0;
  const mode = files ? "files" : "strings";
  for (const u of units) {
    if (mode === "files") { requests.push({ id: "r" + requests.length, items: [u.k] }); continue; }
    if (group.length && (group.length >= MAX_ITEMS || size + u.text.length > MAX_CHARS)) { requests.push({ id: "r" + requests.length, items: group }); group = []; size = 0; }
    group.push(u.k); size += u.text.length;
  }
  if (group.length) requests.push({ id: "r" + requests.length, items: group });
  save("units", Object.fromEntries(units.map((u) => [u.k, u])));
  save("requests", { mode, requests });
  const chars = units.reduce((a, u) => a + u.text.length, 0);
  console.log({ job, mode, units: units.length, requests: requests.length, chars });
}

function buildParams(req, units, mode) {
  const base = { model: MODEL, max_tokens: 16000, output_config: { effort: EFFORT } };
  if (mode === "files") {
    return { ...base, system: SYSTEM_FILES, messages: [{ role: "user", content: units[req.items[0]].text }] };
  }
  const payload = JSON.stringify(req.items.map((k) => ({ k, t: units[k].text })));
  return {
    ...base,
    system: SYSTEM_STRINGS,
    output_config: { effort: EFFORT, format: { type: "json_schema", schema: SCHEMA } },
    messages: [{ role: "user", content: `Translate these items. Return {"items":[{"k","t"}...]} with every k.\n\n${payload}` }],
  };
}

async function estimate() {
  const { mode, requests } = load("requests");
  const units = load("units");
  const done = load("trad", {});
  const todo = requests.filter((r) => r.items.some((k) => !(units[k].text in done)));
  const chars = todo.reduce((a, r) => a + r.items.reduce((b, k) => b + units[k].text.length, 0), 0);
  let ratio = 3.2; // chars per token, fallback
  let sysTokens = 900;
  if (process.env.ANTHROPIC_API_KEY) {
    const client = new Anthropic();
    let c = 0, t = 0;
    for (const r of todo.filter((_, i) => i % Math.max(1, Math.floor(todo.length / 15)) === 0).slice(0, 15)) {
      const p = buildParams(r, units, mode);
      const n = await client.messages.countTokens({ model: p.model, system: p.system, messages: p.messages });
      c += r.items.reduce((b, k) => b + units[k].text.length, 0); t += n.input_tokens;
    }
    ratio = c / Math.max(1, t - sysTokens * 15) || ratio;
  }
  const inTok = chars / ratio + sysTokens * todo.length;
  const outTok = (chars / ratio) * 1.15 + 400 * todo.length; // translation + structure + low-effort thinking allowance
  const [pi, po] = PRICE[MODEL] ?? [NaN, NaN];
  const usd = (inTok * pi + outTok * po) / 1e6 / 2;
  console.log({ job, model: MODEL, requests: todo.length, chars, charsPerToken: +ratio.toFixed(2), inputTokens: Math.round(inTok), outputTokens: Math.round(outTok), batchUSD: +usd.toFixed(2) });
}

async function submit() {
  const client = new Anthropic();
  const { mode, requests } = load("requests");
  const units = load("units");
  const done = load("trad", {});
  const batches = load("batches", []);
  const inFlight = new Set(batches.filter((b) => !b.collected).flatMap((b) => b.ids));
  let todo = requests.filter((r) => !inFlight.has(r.id) && r.items.some((k) => !(units[k].text in done)));
  const sample = opt("--sample");
  if (sample) todo = todo.slice(0, Number(sample));
  for (let i = 0; i < todo.length; i += 20000) {
    const slice = todo.slice(i, i + 20000);
    const b = await client.messages.batches.create({ requests: slice.map((r) => ({ custom_id: r.id, params: buildParams(r, units, mode) })) });
    batches.push({ id: b.id, ids: slice.map((r) => r.id), model: MODEL, created: new Date().toISOString(), collected: false });
    save("batches", batches);
    console.log(`batch ${b.id}: ${slice.length} requests`);
  }
  if (!todo.length) console.log("nothing to submit");
}

async function status() {
  const client = new Anthropic();
  for (const b of load("batches", [])) {
    const r = await client.messages.batches.retrieve(b.id);
    console.log(b.id, r.processing_status, r.request_counts, b.collected ? "(collected)" : "");
  }
}

function validComment(orig, t) {
  const o = orig.trimStart(), n = t.trimStart();
  for (const d of ["/**", "/*", "//", "#", "--"]) if (o.startsWith(d)) { if (!n.startsWith(d)) return false; break; }
  if (o.trimEnd().endsWith("*/") && !n.trimEnd().endsWith("*/")) return false;
  const lo = orig.split("\n").length, ln = t.split("\n").length;
  return Math.abs(lo - ln) <= Math.max(1, Math.round(lo * 0.25));
}

async function collect() {
  const client = new Anthropic();
  const { mode, requests } = load("requests");
  const byId = Object.fromEntries(requests.map((r) => [r.id, r]));
  const units = load("units");
  const trad = load("trad", {});
  const failed = load("failed", {});
  const batches = load("batches", []);
  const usage = { input: 0, output: 0 };
  for (const b of batches.filter((x) => !x.collected)) {
    const r = await client.messages.batches.retrieve(b.id);
    if (r.processing_status !== "ended") { console.log(b.id, "still", r.processing_status); continue; }
    for await (const res of await client.messages.batches.results(b.id)) {
      const req = byId[res.custom_id];
      if (res.result.type !== "succeeded") { failed[res.custom_id] = res.result.type; continue; }
      const msg = res.result.message;
      usage.input += msg.usage.input_tokens; usage.output += msg.usage.output_tokens;
      if (msg.stop_reason !== "end_turn") { failed[res.custom_id] = msg.stop_reason; continue; }
      const text = msg.content.filter((c) => c.type === "text").map((c) => c.text).join("");
      if (mode === "files") { trad[units[req.items[0]].text] = text; delete failed[res.custom_id]; continue; }
      let items;
      try { items = JSON.parse(text).items; } catch { failed[res.custom_id] = "bad json"; continue; }
      let bad = 0;
      for (const { k, t } of items) {
        const u = units[k];
        if (!u || !req.items.includes(k)) continue;
        if (!validComment(u.text, t)) { bad++; continue; }
        trad[u.text] = t;
      }
      const missing = req.items.filter((k) => !(units[k].text in trad)).length;
      if (missing || bad) failed[res.custom_id] = `missing ${missing}, invalid ${bad}`; else delete failed[res.custom_id];
    }
    b.collected = true;
  }
  save("trad", trad); save("failed", failed); save("batches", batches);
  const total = Object.keys(units).length, have = Object.values(units).filter((u) => u.text in trad).length;
  console.log({ translated: have, total, failedRequests: Object.keys(failed).length, usage });
}

function show() {
  const trad = load("trad", {});
  const n = Number(rest[0] ?? 10);
  for (const [o, t] of Object.entries(trad).slice(0, n)) console.log("── PT\n" + o + "\n── EN\n" + t + "\n");
}

const cmds = { prepare, estimate, submit, status, collect, show };
if (!cmds[cmd] || !job) { console.error("usage: translate.mjs prepare|estimate|submit|status|collect|show <job> ..."); process.exit(2); }
await cmds[cmd]();
