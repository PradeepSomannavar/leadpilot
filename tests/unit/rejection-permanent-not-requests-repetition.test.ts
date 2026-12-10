import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const REPEAT_PASSES = new Map<string, string>([
  ["service_contact_changed", "o contato mudou entre a leitura e o lock; a nova tentativa relê e passa"],
  ["appointment_notice_busy", "trava do aviso do Meet ocupada por outra escrita"],
  ["contact_redaction_busy", "trava da anonimização ocupada por outra escrita"],
]);

const ROOT = join(__dirname, "..", "..", "supabase");
const BASELINE = readFileSync(join(ROOT, "baseline.sql"), "utf8");
const CHAIN = readdirSync(join(ROOT, "migrations"))
  .filter((f) => f.endsWith(".sql"))
  .sort()
  .map((f) => readFileSync(join(ROOT, "migrations", f), "utf8"))
  .join("\n");

type Refusal = { funcao: string; mensagem: string; errcode: string };


function latestDefinitions(sql: string): Map<string, { funcao: string; corpo: string }> {
  const last = new Map<string, { funcao: string; corpo: string }>();
  const header = /create\s+(?:or\s+replace\s+)?function\s+(?:"?public"?\.)?"?(\w+)"?\s*\(/gi;
  for (const m of sql.matchAll(header)) {
    let i = m.index + m[0].length;
    let depth = 1;
    let commas = 0;
    const startArgs = i;
    while (depth > 0 && i < sql.length) {
      const c = sql[i++];
      if (c === "(") depth++;
      else if (c === ")") depth--;
      else if (c === "," && depth === 1) commas++;
    }
    const arity = sql.slice(startArgs, i - 1).trim() === "" ? 0 : commas + 1;

    const opening = /\$(\w*)\$/.exec(sql.slice(i));
    if (!opening) continue;
    const startBody = i + opening.index + opening[0].length;
    const end = sql.indexOf(opening[0], startBody);
    if (end < 0) continue;
    const functionValue = (m[1] ?? "").toLowerCase();
    last.set(`${functionValue}/${arity}`, { funcao: functionValue, corpo: sql.slice(startBody, end) });
  }
  return last;
}

function refusalsVigentes(sql: string): Refusal[] {
  const refusals: Refusal[] = [];
  for (const { funcao: functionValue, corpo: body } of latestDefinitions(sql).values()) {
    for (const [, message = "", errcode = ""] of body.matchAll(/raise\s+exception\s+'([^']+)'[^;]*?errcode\s*=\s*'(\w+)'/gi)) {
      refusals.push({ funcao: functionValue, mensagem: message, errcode: errcode.toUpperCase() });
    }
  }
  return refusals;
}

type Handler = { funcao: string; condicao: string; capturaPT409: boolean };

function handlersDoCodeOld(sql: string): Handler[] {
  const defs = [...latestDefinitions(sql).values()];
  const names = new Set(defs.map((d) => d.funcao));
  const calls = new Map<string, Set<string>>();
  for (const { funcao: functionValue, corpo: body } of defs) {
    const alvos = calls.get(functionValue) ?? new Set<string>();
    for (const [, name = ""] of body.matchAll(/\b(\w+)\s*\(/g)) {
      const n = name.toLowerCase();
      if (n !== functionValue && names.has(n)) alvos.add(n);
    }
    calls.set(functionValue, alvos);
  }
  const raisesPT409 = new Set(defs.filter((d) => /errcode\s*=\s*'PT409'/i.test(d.corpo)).map((d) => d.funcao));
  for (let changed = true; changed; ) {
    changed = false;
    for (const [functionValue, alvos] of calls) {
      if (!raisesPT409.has(functionValue) && [...alvos].some((a) => raisesPT409.has(a))) {
        raisesPT409.add(functionValue);
        changed = true;
      }
    }
  }
  const handlers: Handler[] = [];
  for (const { funcao: functionValue, corpo: body } of defs) {
    if (!raisesPT409.has(functionValue)) continue;
    for (const [, condition = ""] of body.matchAll(/\bwhen\s+([\s\S]*?)\s+then\b/gi)) {
      if (!/serialization_failure|sqlstate\s+'40001'/i.test(condition)) continue;
      handlers.push({ funcao: functionValue, condicao: condition, capturaPT409: /sqlstate\s+'PT409'/i.test(condition) });
    }
  }
  return handlers;
}

describe.each([
  ["baseline.sql", BASELINE],
  ["cadeia de migrations", CHAIN],
])("permanent refusal does not ask for repetition — %s", (nameLocal, sql) => {
  const refusals = refusalsVigentes(sql);

  it("no permanent refusal exits with 40001", () => {
    const askRepetition = refusals
      .filter((r) => r.errcode === "40001" && !REPEAT_PASSES.has(r.mensagem))
      .map((r) => `${r.funcao}: ${r.mensagem}`);
    expect(askRepetition).toEqual([]);
  });

  it("handler that captured 40001 around who now raises PT409 captures both", () => {
    const escapam = handlersDoCodeOld(sql)
      .filter((h) => !h.capturaPT409)
      .map((h) => `${h.funcao}: when ${h.condicao}`);
    expect(escapam).toEqual([]);
  });

  it("the probe sees both sides (it is not blind)", () => {

    expect(handlersDoCodeOld(sql).some((h) => h.funcao === "fn_appointment_recover")).toBe(true);

    expect(refusals.some((r) => r.funcao === "fn_service_status" && r.mensagem === "service_contact_changed" && r.errcode === "40001")).toBe(true);
    expect(refusals.some((r) => r.funcao === "fn_service_event_origin" && r.mensagem === "service_stale" && r.errcode === "PT409")).toBe(true);
  });
});
