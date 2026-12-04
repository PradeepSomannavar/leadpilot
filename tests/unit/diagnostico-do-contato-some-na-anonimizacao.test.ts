import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  aplicarDiagnostico,
  autoriaDoUsuario,
  CHAVES_DO_DIAGNOSTICO,
  diagnosticoVazio,
  lerDiagnostico,
} from "@/lib/contacts/diagnostico-do-contato";

const ROOT = join(__dirname, "..", "..");
const baseline = readFileSync(join(ROOT, "supabase", "baseline.sql"), "utf8");

function lastDefinition(head: string, end: string): string {
  const i = baseline.toLowerCase().lastIndexOf(head.toLowerCase());
  expect(i, `não achei "${head}" no baseline`).toBeGreaterThanOrEqual(0);
  return baseline.slice(i, baseline.indexOf(end, i) + end.length);
}

describe("anonymization erases the diagnosis from the record", () => {
  it("⭐ the trigger function (last definition) exchanges the ENTIRE custom_fields for {}", () => {
    const body = lastDefinition(
      "create or replace function public.fn_contato_anonimizado_limpa_campos_personalizados",
      "$$;",
    ).replace(/\s+/g, " ");
    expect(body).toContain("new.custom_fields := '{}'::jsonb;");


    expect(body).not.toMatch(/custom_fields\s*-\s*'/);
  });

  it("the trigger fires when the contact becomes anonymized", () => {
    const trigger = lastDefinition(
      "create trigger trg_contacts_anonimizado_limpa_custom_fields",
      ";",
    ).replace(/\s+/g, " ");
    expect(trigger).toContain("before update of is_anonymized on public.contacts");
    expect(trigger).toContain("new.is_anonymized = true");
    expect(trigger).toContain("fn_contato_anonimizado_limpa_campos_personalizados()");
  });

  it("⭐ every diagnostic key is saved INSIDE custom_fields", () => {
    const recorded = aplicarDiagnostico(
      {},
      { segmento: "", cnpj: "", resumo: "", oferta: "", observacoes: "" },
      {
        segmento: "Padaria",
        cnpj: "11.222.333/0001-81",
        resumo: "Sem cardápio online.",
        oferta: "Cardápio pelo WhatsApp.",
        observacoes: "Dono atende à tarde.",
      },
      autoriaDoUsuario("22222222-2222-4222-8222-222222222222"),
    );

    expect(Object.keys(recorded).sort()).toEqual(Object.values(CHAVES_DO_DIAGNOSTICO).sort());


    for (const key of Object.values(CHAVES_DO_DIAGNOSTICO)) {
      expect(baseline, `"${key}" virou coluna no baseline`).not.toMatch(
        new RegExp(`(^\\s+"${key}" |add column (if not exists )?"?${key}"?\\s)`, "im"),
      );
    }
  });

  it("the custom_fields of an anonymized ({}) leaves the tab empty", () => {
    expect(diagnosticoVazio(lerDiagnostico({}))).toBe(true);
  });
});
