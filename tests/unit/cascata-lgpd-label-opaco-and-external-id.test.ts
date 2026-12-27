import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const DIR_MIGRATIONS = join(process.cwd(), "supabase", "migrations");
const BASELINE = readFileSync(join(process.cwd(), "supabase", "baseline.sql"), "utf8");
const NAME = "fn_lgpd_cascade_redact_contact";
const BRAND = `create or replace function public.${NAME}(`;


function lastDefinition(text: string): string {
  const start = text.lastIndexOf(BRAND);
  if (start < 0) return "";
  const end = text.indexOf("create or replace function", start + BRAND.length);
  return text.slice(start, end < 0 ? text.length : end);
}

function read(name: string): string {
  return readFileSync(join(DIR_MIGRATIONS, name), "utf8");
}

const files = readdirSync(DIR_MIGRATIONS)
  .filter((f) => f.endsWith(".sql"))
  .sort();

const thatRedefinem = files.filter((f) => read(f).includes(BRAND));
const lastInChain =
  thatRedefinem.length > 0 ? lastDefinition(read(thatRedefinem[thatRedefinem.length - 1]!)) : "";
const lastInBaseline = lastDefinition(BASELINE);


const LABEL_OPACO = "v_anon_label := public.fn_lgpd_rotulo_anonimizado(p_contact_id);";

const LABEL_ID = "substring(p_contact_id::text from 1 for 8)";
const STEP_3_BRAND = "media_derived_text = null,";

describe("the LGPD cascade has an opaque label and resets the external_id (#2342)", () => {
  it("the probe is alive — the function exists in both origins and the chain has history", () => {
    expect(thatRedefinem.length, "nenhuma migration redefine a cascata — o parser mudou?").toBeGreaterThan(1);
    expect(lastInBaseline, "a última definição da cascata sumiu do baseline").not.toBe("");
    expect(lastInChain, "nenhuma migration redefine a cascata").not.toBe("");

    expect(thatRedefinem.some((f) => f.includes("_0019_"))).toBe(true);
  });

  it("IN THE CHAIN: the label comes from the new function, and there is no part of the id in it", () => {
    expect(lastInChain, "a última definição da cadeia não chama a função de rótulo opaco").toContain(
      LABEL_OPACO,
    );
    expect(
      lastInChain,
      "a última definição da cadeia ainda deriva o rótulo do id do contato",
    ).not.toContain(LABEL_ID);
  });

  it("AT BASELINE: the same, melee", () => {
    expect(lastInBaseline, "o apêndice do baseline não chama a função de rótulo opaco").toContain(
      LABEL_OPACO,
    );
    expect(
      lastInBaseline,
      "o apêndice do baseline ainda deriva o rótulo do id do contato",
    ).not.toContain(LABEL_ID);
  });

  it("the `messages` step resets the `external_id`, and the rest of the step remains the same", () => {
    for (const [origin, text] of [
      ["cadeia", lastInChain],
      ["baseline", lastInBaseline],
    ] as const) {
      expect(text, `o passo 3 do ${origin} não zera o external_id`).toContain(
        "external_id = null,",
      );
      expect(text, `o passo 3 do ${origin} deixou de redigir o corpo`).toContain(
        "body = '[mensagem anonimizada]'",
      );
      expect(text, `o passo 3 do ${origin} não redige mais mídia`).toContain(STEP_3_BRAND);
    }
  });

  it("the fix is FORWARD-FIX: it comes out in a later migration than those already applied", () => {
    const last = thatRedefinem[thatRedefinem.length - 1]!;
    expect(last, "o conserto reescreveu uma migration já aplicada em vez de abrir uma nova").not.toMatch(
      /_(0019|0477|0482|0483|0497|0620)_/,
    );
    expect(read(last), "a migration do conserto não carrega o rótulo opaco").toContain(LABEL_OPACO);
  });

  it("0620 continues with the old body — history has not been rewritten", () => {
    const applied = thatRedefinem.find((f) => f.includes("_0620_"));
    expect(applied, "a 0620 sumiu da árvore").toBeTruthy();
    const text = read(applied!);
    expect(text, "a 0620 foi editada — migration aplicada é intocável").toContain(LABEL_ID);
    expect(text, "a 0620 foi editada — o passo 3 dela não mexia no external_id").not.toMatch(
      /^\s*external_id = null,$/m,
    );
  });

  it("the label function exists in the baseline, BEFORE the SCAN block anon", () => {
    const helper = BASELINE.indexOf("create or replace function public.fn_lgpd_rotulo_anonimizado(");
    const scan = BASELINE.indexOf("-- ---- VARREDURA anon:");
    expect(helper, "a função de rótulo opaco não está no baseline").toBeGreaterThan(-1);
    expect(scan, "o bloco da VARREDURA anon sumiu do baseline").toBeGreaterThan(-1);
    expect(helper, "a função de rótulo opaco ficou DEPOIS da VARREDURA anon").toBeLessThan(scan);

    const end = BASELINE.indexOf("create or replace function", helper + 10);
    const body = BASELINE.slice(helper, end < 0 ? BASELINE.length : end);
    const executable = body
      .split("\n")
      .filter((row) => !row.trim().startsWith("--"))
      .join("\n");
    expect(executable).toContain("md5(random()::text || clock_timestamp()::text)");
    expect(executable, "a função de rótulo leu o id para gerar o sufixo").not.toContain(
      "::text from 1 for 8",
    );
  });
});
