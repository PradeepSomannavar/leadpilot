// node tools/english-migration/sql-rename.mjs input.sql output.sql
// Input: PG15 pg_dump (standard_conforming_strings, INSERTs rather than COPY).
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const maps = {};
for (let i = 1; i <= 5; i++) {
  const url = new URL(`../../docs/english-migration/maps/05-db/W2-DB-0${i}.json`, import.meta.url);
  for (const [kind, entries] of Object.entries(JSON.parse(readFileSync(url, "utf8")))) {
    const target = maps[kind] ??= Object.create(null);
    for (const [key, value] of Object.entries(entries)) {
      if (key in target && JSON.stringify(target[key]) !== JSON.stringify(value))
        throw Error(`Conflicting ${kind}: ${key}`);
      target[key] = value;
    }
  }
}

const columns = new Map();
for (const [path, name] of Object.entries(maps.columns)) {
  const [table, field] = path.split(".");
  if (!columns.has(field)) columns.set(field, new Map());
  columns.get(field).set(table, name);
}
const phrases = new RegExp(`(?<![a-z0-9])(?:${[...Object.keys(maps.tables), ...columns.keys()]
  .sort((a, b) => b.length - a.length).join("|")})(?![a-z0-9])`, "g");
const values = new Map();
for (const [path, group] of Object.entries(maps.values)) {
  for (const [old, name] of Object.entries(group)) {
    if (!values.has(old)) values.set(old, []);
    values.get(old).push([path.split(".")[0], name]);
  }
}

// Use the original identifier ordering for every multi-trigger table, including
// unchanged triggers. The same trigger may fire on several overlapping events.
export function orderedTriggers(sql) {
  const tables = new Map();
  for (const [, name, table] of sql.matchAll(/^CREATE TRIGGER (\w+) .*? ON public\.(\w+) /gm)) {
    if (!tables.has(table)) tables.set(table, []);
    tables.get(table).push(name);
  }
  const names = new Map();
  for (const [table, group] of tables) {
    const translated = group.sort().map(n => maps.triggers[n] ?? n);
    if (translated.every((n, i) => !i || n > translated[i - 1])) continue;
    group.forEach((n, i) => names.set(`${table}.${n}`, `t${String(i + 1).padStart(2, "0")}_${translated[i]}`));
  }
  return names;
}

// Tokenize before splitting statements: semicolons inside functions and
// quoted strings do not terminate the containing statement.
function* statements(sql) {
  const token = /--[^\n]*|\/\*|[eE]'(?:\\[\s\S]|''|[^'\\])*'|'(?:''|[^'])*'|"(?:""|[^"])*"|\$\w*\$|[a-zA-Z_][\w$]*|;|[^a-zA-Z_$'";/-]+|[\$/-]/gy;
  let parts = [];
  while (token.lastIndex < sql.length) {
    const start = token.lastIndex;
    const match = token.exec(sql);
    if (!match) throw Error(`Unclosed quote at offset ${start}`);
    let text = match[0];
    if (text === "/*") {
      let depth = 1;
      const marker = /\/\*|\*\//g;
      marker.lastIndex = token.lastIndex;
      while (depth) {
        const next = marker.exec(sql);
        if (!next) throw Error("Unclosed SQL comment");
        depth += next[0] === "/*" ? 1 : -1;
      }
      token.lastIndex = marker.lastIndex;
      text = sql.slice(start, token.lastIndex);
    } else if (text.startsWith("$") && text.length > 1) {
      const end = sql.indexOf(text, token.lastIndex);
      if (end < 0) throw Error(`Unclosed ${text}`);
      token.lastIndex = end + text.length;
      text = sql.slice(start, token.lastIndex);
    }
    parts.push(text);
    if (text === ";") {
      yield parts;
      parts = [];
    }
  }
  if (parts.length) yield parts;
}

function literal(s, context, before, triggers) {
  if (/^\s*(?:create|alter|drop|select|update|insert|delete|grant|revoke)\s/i.test(s)
      && /\b(?:execute|format\s*\()\s*$/i.test(before))
    return convert(s.replaceAll("''", "'"), triggers, context).replaceAll("'", "''");
  if (context.includes("storage.buckets") || /\bbucket(?:_id)?\s*=\s*\(*$/i.test(before))
    return maps.buckets[s] ?? s;
  if (s === "propostas") return context.includes("storage_redaction_queue") ? "proposals" : s;
  if (s.startsWith("public.")) {
    const key = s.slice(7);
    return "public." + (maps.functions[key] ?? maps.tables[key] ?? key);
  }
  if (/^(?:\^)?(?:Meta)?Etapa:/.test(s))
    return s.replace(/(Meta)?Etapa:/, (_, meta) => meta ? "meta_stage:" : "stage:");
  if (/^\s*[\[{]/.test(s)) {
    for (const [path, keys] of Object.entries(maps.jsonKeys)) {
      if (!context.includes(path.split(".")[1])) continue;
      const enums = maps.values[path] ?? {};
      return s.replace(/"([\w-]+)"(\s*:)?/g, (match, word, colon) =>
        `"${(colon ? keys : enums)[word] ?? word}"${colon ?? ""}`);
    }
  }
  if (/(?:->>?|\?)\s*$/.test(before)) {
    for (const [path, keys] of Object.entries(maps.jsonKeys))
      if (context.includes(path.split(".")[1]) && Object.hasOwn(keys, s)) return keys[s];
    return s;
  }
  const candidates = values.get(s);
  if (candidates) {
    if (/^(administrativa|cobranca)$/.test(s)) return maps.values["organizations.suspended_kind"][s];
    if (s === "nao_sei") return "unknown";
    if (s === "fusao" && context.includes("phone_whatsapp")) return "merge";
    if (s === "ativa" && context.includes("fn_cadencia_inscrever")) return "active";
    if (context.includes("fn_definir_carteira")) return maps.values["contacts.carteira_origem"][s] ?? s;
    if (context.includes("fn_tipo_do_telefone")) return maps.values["contacts.phone_type"][s] ?? s;
    if (context.includes("fn_definir_aviso_de_caso")) return maps.values["config_aviso_de_caso.destino_modo"][s] ?? s;
    const hit = candidates.find(([table]) => context.includes(table));
    if (hit) return hit[1];
    if (s === "fixo") return /phone_type|contact_phones/.test(context) ? "landline" : "fixed";
    if (s === "aberto") return /cadencia|cadence/.test(context) ? "opened" : "open";
  }
  if (maps.tables[s] && /tg_table_name|fn_lgpd_anonymize_contact/i.test(context)) return maps.tables[s];
  if (context.includes("modulo_secoes_lgpd"))
    return s.replace(/\b\w+\b/g, w => maps.tables[w] ?? columns.get(w)?.values().next().value ?? w);
  return s;
}

function convert(sql, triggers, parent = "") {
  const output = [];
  for (const parts of statements(sql)) {
    const code = parts.map(p => /^(?:--|\/\*|'|\$)/.test(p) ? " " : p.replaceAll('"', "")).join("");
    const context = code + " " + parent;
    const tables = [...code.matchAll(/\b(?:from|join|update|into|table|on|column)\s+(?:only\s+)?(?:public\.)?(\w+)(?:\s+(?:as\s+)?(\w+))?/gi)];
    const triggerTable = code.match(/^\s*(?:create|alter|drop)\s+trigger\b[\s\S]*?\bon\s+(?:public\.)?(\w+)/i)?.[1];
    const table = triggerTable ?? tables[0]?.[1];
    let before = "";
    for (const part of parts) {
      let result = part;
      const tag = part.match(/^\$\w*\$/)?.[0];
      if (tag && /\b(?:as|do|execute|format\s*\()\s*$/i.test(before))
        result = tag + convert(part.slice(tag.length, -tag.length), triggers, context) + tag;
      else if (part.startsWith("'") && !/^\s*comment\s/i.test(code))
        result = "'" + literal(part.slice(1, -1), context, before, triggers) + "'";
      else if (/^[a-z_"]/i.test(part) && !/^[Ee]'/.test(part)) {
        const quoted = part.startsWith('"');
        const id = quoted ? part.slice(1, -1) : part.toLowerCase();
        const owner = before.match(/(\w+)\.\s*$/)?.[1];
        const field = w => {
          const choices = columns.get(w);
          if (!choices) return w;
          const target = owner && tables.find(t => t[2] === owner)?.[1];
          return choices.get(target ?? owner) ?? choices.get(table)
            ?? [...choices].find(([t]) => context.includes(t))?.[1]
            ?? choices.values().next().value;
        };
        const kind = before.match(/\b(constraint|index|policy)\s+(?:public\.)?$/i)?.[1].toLowerCase();
        let name = triggers.get(`${table}.${id}`) ?? maps.triggers[id] ?? maps.functions[id] ?? maps.tables[id];
        if (kind) {
          const group = { index: maps.indexes, policy: maps.policies, constraint: maps.constraints }[kind];
          name = group[id]
            ?? id.replace(phrases, w => maps.tables[w] ?? field(w));
          if (id === "propostas: leitura por organizacao") name = "proposals_read_by_organization";
        }
        name ??= maps.constraints[id] ?? maps.indexes[id] ?? maps.policies[id] ?? field(id);
        if (name !== id) result = quoted ? `"${name}"` : name;
      }
      output.push(result);
      if (!/^(?:--|\/\*)/.test(part)) before = (before + part).slice(-160);
    }
  }
  return output.join("");
}

export function rename(sql) {
  return convert(sql, orderedTriggers(sql));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , input, output] = process.argv;
  if (!input || !output || input === output) throw Error("Specify separate input and output SQL paths");
  writeFileSync(output, rename(readFileSync(input, "utf8")));
}
