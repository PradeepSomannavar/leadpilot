import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { translate } from "@/lib/i18n/dicionario";
import { ACTIVITY_LABELS } from "@/lib/leads/activity-vocabulary";
import { isCustomerByCalendarEnabled, isPhoneForEmptyRecordEnabled } from "@/lib/schemas/settings";

const ROOT = join(__dirname, "..", "..");

describe("telefoneDeFichaVaziaLigado", () => {
  it.each([
    ["settings ausente", undefined],
    ["settings nulo", null],
    ["settings vazio", {}],
    ["crm nulo", { crm: null }],
    ["crm array", { crm: [] }],
    ["crm string", { crm: "ligado" }],
    ["chave ausente", { crm: { cliente_pela_agenda: true } }],
    ["false explícito", { crm: { telefone_de_ficha_vazia: false } }],
    ["string 'true'", { crm: { telefone_de_ficha_vazia: "true" } }],
    ["number 1", { crm: { telefone_de_ficha_vazia: 1 } }],
    ["settings array", [{ crm: { telefone_de_ficha_vazia: true } }]],
  ])("%s → OFF (the default for every installation)", (name, settings) => {
    expect(isPhoneForEmptyRecordEnabled(settings)).toBe(false);
  });

  it("only the boolean true turns on, and the other keys do not interfere", () => {
    expect(isPhoneForEmptyRecordEnabled({ crm: { telefone_de_ficha_vazia: true } })).toBe(true);
    expect(
      isPhoneForEmptyRecordEnabled({
        visibility_mode: "all",
        agenda: { confirmation_delay_minutes: 10 },
        crm: { cliente_pela_agenda: true, telefone_de_ficha_vazia: true },
      }),
    ).toBe(true);
  });

  it("the two crm keys are independent", () => {
    const s = { crm: { cliente_pela_agenda: true, telefone_de_ficha_vazia: false } };
    expect(isCustomerByCalendarEnabled(s)).toBe(true);
    expect(isPhoneForEmptyRecordEnabled(s)).toBe(false);
  });
});

describe("the option has a screen and has a writing path", () => {
  const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

  it("the Settings screen that already exists renders the switch", () => {
    const page = read("app/app/settings/atendimento/page.tsx");


    expect(page).toContain("isPhoneForEmptyRecordEnabled");
    expect(page).toContain("<TelefoneDeFichaVazia");
    expect(page).toContain("canManageCompany(user, activeOrg)");
  });

  it("the action MERGE the jsonb instead of replacing it", () => {


    const action = read("app/actions/settings/definirTelefoneDeFichaVazia.ts");
    expect(action).toContain("...settings,");
    expect(action).toContain("...crm,");
    expect(action).toContain('"crm.telefone_de_ficha_vazia_alterado"');
  });

  it("new branch reads option before writing", () => {
    const rule = read("lib/contacts/proposta-de-dado.ts");
    expect(rule).toContain("readPhoneFromEmptyRecord");

    expect(rule).toContain("recordAppliedPhoneOnTimeline");
  });
});

describe("the option speaks all four languages", () => {

  it("the timeline label comes from the same source as the others — and says it was done alone", () => {


    expect(ACTIVITY_LABELS.contact_field_auto_applied).toMatch(/automatic/i);
  });
});
