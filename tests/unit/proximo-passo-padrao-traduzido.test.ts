import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { PROXIMO_PASSO_DA_MENSAGEM_NOVA } from "@/lib/atendimento/proximo-passo-padrao";
import { traduzir } from "@/lib/i18n/dicionario";

const BASELINE = readFileSync("supabase/baseline.sql", "utf8");
const PANEL = readFileSync("components/inbox/CRMSidePanel.tsx", "utf8");


function lastDefinition(name: string): string {
  const i = BASELINE.lastIndexOf(`create or replace function public.${name}`);
  expect(i, `${name} não está no baseline`).toBeGreaterThan(0);
  return BASELINE.slice(i, BASELINE.indexOf("$$;", i));
}

describe("the next standard step of new demand", () => {
  it("is the exact text that the bank function writes", () => {
    const body = lastDefinition("fn_service_inbound");
    expect(body).toContain(`'${PROXIMO_PASSO_DA_MENSAGEM_NOVA}'`);
  });


  it("the conversation panel recognizes and translates it", () => {
    expect(PANEL).toContain("d.proximo_passo === PROXIMO_PASSO_DA_MENSAGEM_NOVA");
    expect(PANEL).toContain("t(PROXIMO_PASSO_DA_MENSAGEM_NOVA)");
  });
});
