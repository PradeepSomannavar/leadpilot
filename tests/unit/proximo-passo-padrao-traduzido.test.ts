import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { NEW_MESSAGE_NEXT_STEP } from "@/lib/customer-service/proximo-passo-padrao";
import { translate } from "@/lib/i18n/dicionario";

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
    expect(body).toContain(`'${NEW_MESSAGE_NEXT_STEP}'`);
  });


  it("the conversation panel recognizes and translates it", () => {
    expect(PANEL).toContain("d.proximo_passo === NEW_MESSAGE_NEXT_STEP");
    expect(PANEL).toContain("t(NEW_MESSAGE_NEXT_STEP)");
  });
});
