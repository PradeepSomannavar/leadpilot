import { describe, it, expect } from "vitest";

import {
  MAX_CAMPOS_DO_NEGOCIO,
  MENSAGEM_DO_TETO_DE_CAMPOS_DO_NEGOCIO,
  pipelineConfigPatchSchema,
  type CustomFieldDef,
} from "@/lib/schemas/settings";
import {
  MAX_CAMPOS_DO_FUNIL,
  comNovoCampo,
} from "@/lib/webhooks/campo-da-captacao";


function ofDeal(quantity: number, prefix = "n"): CustomFieldDef[] {
  return Array.from({ length: quantity }, (_, i) => ({
    key: `${prefix}${i}`,
    label: `Negócio ${i}`,
    type: "text" as const,
  }));
}


function ofContact(quantity: number): CustomFieldDef[] {
  return Array.from({ length: quantity }, (_, i) => ({
    key: `c${i}`,
    label: `Contato ${i}`,
    type: "text" as const,
    escopo: "contato" as const,
  }));
}

function validate(fields: CustomFieldDef[]) {
  return pipelineConfigPatchSchema.safeParse({ fields });
}

function messages(result: ReturnType<typeof validate>): string {
  return result.success ? "" : result.error.issues.map((i) => i.message).join(" · ");
}

describe("cota of fields of the funil (#3111)", () => {
  it("aceita the teto of 50 fields of the NEGÓCIO with fields of the contact junto", () => {

    const r = validate([...ofDeal(MAX_CAMPOS_DO_NEGOCIO), ...ofContact(20)]);
    expect(r.success).toBe(true);
  });

  it("rejection 51 fields of the NEGÓCIO with message legível", () => {
    const r = validate(ofDeal(MAX_CAMPOS_DO_NEGOCIO + 1));
    expect(r.success).toBe(false);
    expect(messages(r)).toContain(MENSAGEM_DO_TETO_DE_CAMPOS_DO_NEGOCIO);

    expect(messages(r)).toContain("50");
    expect(messages(r)).toMatch(/deal/i);
    expect(messages(r)).toContain("Contact fields");

    expect(messages(r)).toContain("Received 51");
  });

  it("the field of the contact nãthe consome the cota of the negócio", () => {


    expect(validate([...ofDeal(40), ...ofContact(30)]).success).toBe(true);

    expect(validate([...ofDeal(MAX_CAMPOS_DO_NEGOCIO), ...ofContact(100)]).success).toBe(true);

    expect(validate([...ofDeal(MAX_CAMPOS_DO_NEGOCIO + 1), ...ofContact(5)]).success).toBe(false);
  });

  it("CONTROLE: the régua antiga of the negócio continues inteira (teto and ausência of escopo)", () => {

    expect(validate(ofDeal(MAX_CAMPOS_DO_NEGOCIO)).success).toBe(true);
    expect(validate(ofDeal(MAX_CAMPOS_DO_NEGOCIO + 1)).success).toBe(false);


    expect(validate([...ofDeal(MAX_CAMPOS_DO_NEGOCIO), ...ofContact(1)]).success).toBe(true);

    expect(validate(ofContact(200)).success).toBe(true);
  });
});

describe("captaçãthe of field of the funil (#3111)", () => {
  it("the captaçãthe nãthe trava with the funil cheio of field of the contact", () => {

    // do NEGÓCIO e isto passa (antes do conserto era recusado como "limite").
    const mixed = [...ofDeal(20), ...ofContact(30)];
    const r = comNovoCampo(mixed, "novo", "New", "text");
    expect(r.ok).toBe(true);
  });

  it("the captaçãthe continues recusando when the 50 fields of the NEGÓCIO estãthe cheios", () => {
    const full = [...ofDeal(MAX_CAMPOS_DO_FUNIL), ...ofContact(10)];
    expect(comNovoCampo(full, "novo", "New", "text")).toEqual({
      ok: false,
      motivo: "limite",
    });
  });
});
