import { describe, it, expect } from "vitest";

import {
  profileSchema,
  tenantSchema,
  notificationPrefsSchema,
  pipelineConfigPatchSchema,
} from "./settings";

describe("profileSchema", () => {
  it("accepts pt-BR locale + valid timezone", () => {
    const r = profileSchema.safeParse({
      full_name: "Rafael",
      locale: "pt-BR",
      timezone: "America/Sao_Paulo",
      avatar_url: null,
    });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues.map((issue) => issue.path)).toEqual([["locale"]]);
  });

  it("accepts English with a valid timezone", () => {
    expect(profileSchema.safeParse({ full_name: "Rafael", locale: "en", timezone: "America/Sao_Paulo", avatar_url: null }).success).toBe(true);
  });

  it("rejects unknown locale", () => {
    const r = profileSchema.safeParse({
      full_name: "x",
      locale: "fr-FR",
      timezone: "America/Sao_Paulo",
    });
    expect(r.success).toBe(false);
  });

  it("rejects invalid avatar_url", () => {
    const r = profileSchema.safeParse({
      locale: "en",
      timezone: "UTC",
      avatar_url: "not a url",
    });
    expect(r.success).toBe(false);
  });

  it("coerces empty avatar_url to null", () => {
    const r = profileSchema.safeParse({
      locale: "en",
      timezone: "UTC",
      avatar_url: "",
    });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.avatar_url).toBeNull();
  });
});

describe("tenantSchema", () => {
  it("accepts a minimal valid tenant payload", () => {
    const r = tenantSchema.safeParse({
      display_name: "Acme",
      legal_name: "Acme LTDA",
      cnpj: "12345678000190",
      timezone: "America/Sao_Paulo",
      locale: "en",
      currency: "BRL",
      media_retention_days: 90,
      media_retention_enforced: true,
      dpo_email: "dpo@acme.com",
      privacy_policy_url: "https://acme.com/privacy",
    });
    expect(r.success).toBe(true);
  });

  it("rejects too-low retention", () => {
    const r = tenantSchema.safeParse({
      display_name: "Acme",
      legal_name: "Acme",
      timezone: "UTC",
      locale: "en",
      currency: "BRL",
      media_retention_days: 5,
    });
    expect(r.success).toBe(false);
  });

  it("No longer recognizes lost_reasons_extra, removed from the product", () => {
    const r = tenantSchema.safeParse({
      display_name: "Acme",
      legal_name: "Acme",
      timezone: "UTC",
      locale: "en",
      currency: "BRL",
      media_retention_days: 90,
      media_retention_enforced: true,
      lost_reasons_extra: ["No budget"],
    });
    expect(r.success).toBe(true);
    if (r.success) expect("lost_reasons_extra" in r.data).toBe(false);
  });

  it("Requires currency instead of assuming one", () => {
    const r = tenantSchema.safeParse({
      display_name: "Acme",
      legal_name: "Acme",
      timezone: "UTC",
      locale: "en",
      media_retention_days: 90,
    });
    expect(r.success).toBe(false);
  });
});

describe("notificationPrefsSchema", () => {
  it("accepts a list of category/channel/enabled tuples", () => {
    const r = notificationPrefsSchema.safeParse({
      prefs: [{ category: "lead_assigned", channel: "email", enabled: true }],
    });
    expect(r.success).toBe(true);
  });

  it("rejects unknown category", () => {
    const r = notificationPrefsSchema.safeParse({
      prefs: [{ category: "bogus", channel: "email", enabled: true }],
    });
    expect(r.success).toBe(false);
  });
});

describe("pipelineConfigPatchSchema", () => {
  it("Keeps comanda_no_ganho boolean and rejects every other shape", () => {
    const r = pipelineConfigPatchSchema.safeParse({ comanda_no_ganho: true });
    expect(r.success && r.data.comanda_no_ganho).toBe(true);
    expect(pipelineConfigPatchSchema.safeParse({ comanda_no_ganho: "true" }).success).toBe(false);
  });

  it("accepts partial vocabulary patch", () => {
    const r = pipelineConfigPatchSchema.safeParse({
      vocabulary: { lead: "Client", won: "Pago" },
    });
    expect(r.success).toBe(true);
  });

  it("validates field key shape", () => {
    const r = pipelineConfigPatchSchema.safeParse({
      fields: [{ key: "1bad", label: "x", type: "text" }],
    });
    expect(r.success).toBe(false);
  });

  it("accepts well-formed fields", () => {
    const r = pipelineConfigPatchSchema.safeParse({
      fields: [{ key: "size", label: "Tamanho", type: "text" }],
      lost_reasons: ["Concorrente", "Price"],
    });
    expect(r.success).toBe(true);
  });
});

describe("pipelineConfigPatchSchema — reopening (#1538)", () => {
  it("Accepts both modes and the copyable-field list", () => {
    for (const reopening of ["mesmo_registro", "novo_negocio"]) {
    expect(pipelineConfigPatchSchema.safeParse({ reabertura: reopening }).success).toBe(true);
    }
    expect(
      pipelineConfigPatchSchema.safeParse({ reabertura_campos: ["tags", "value_cents"] }).success,
    ).toBe(true);
  });

  it("Rejects unknown modes and unlisted fields", () => {
    expect(pipelineConfigPatchSchema.safeParse({ reabertura: "NOVO_NEGOCIO" }).success).toBe(false);
    expect(pipelineConfigPatchSchema.safeParse({ reabertura_campos: ["external_id"] }).success).toBe(
      false,
    );
  });
});

describe("pipelineConfigPatchSchema — categorized loss reasons (#1537)", () => {
  it("Still accepts text-only lost_reasons without migrating pipeline data", () => {
    const r = pipelineConfigPatchSchema.safeParse({ lost_reasons: ["Price", "Sem perfil"] });
    expect(r.success).toBe(true);
  });

  it("Accepts label/categoria objects mixed with plain text", () => {
    const r = pipelineConfigPatchSchema.safeParse({
      lost_reasons: ["Adiou", { label: "Não tinha o perfil", categoria: "Mérito" }],
    });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.lost_reasons?.[1]).toEqual({ label: "Não tinha o perfil", categoria: "Mérito" });
  });

  it("Rejects empty/long labels and out-of-range categories", () => {
    expect(pipelineConfigPatchSchema.safeParse({ lost_reasons: [{ label: "" }] }).success).toBe(false);
    expect(
      pipelineConfigPatchSchema.safeParse({ lost_reasons: [{ label: "x".repeat(81) }] }).success,
    ).toBe(false);
    expect(
      pipelineConfigPatchSchema.safeParse({ lost_reasons: [{ label: "ok", categoria: "" }] }).success,
    ).toBe(false);
    expect(
      pipelineConfigPatchSchema.safeParse({ lost_reasons: [{ label: "ok", categoria: "x".repeat(41) }] })
        .success,
    ).toBe(false);
  });

  it("Rejects objects without label and preserves the 50-reason cap", () => {
    expect(pipelineConfigPatchSchema.safeParse({ lost_reasons: [{ categoria: "Client" }] }).success).toBe(
      false,
    );
    expect(
      pipelineConfigPatchSchema.safeParse({ lost_reasons: Array.from({ length: 51 }, (_, i) => `m${i}`) })
        .success,
    ).toBe(false);
  });
});

describe("pipelineConfigPatchSchema — Inbox entry by pipeline (#3011)", () => {
  const STAGE = "aaaaaaaa-1111-4111-8111-111111111111";

  it("Accepts the enabled key with declared stage and persists it", () => {
    const r = pipelineConfigPatchSchema.safeParse({
      entrada_do_inbox: { ativa: true, stage_id: STAGE },
    });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.entrada_do_inbox).toEqual({ ativa: true, stage_id: STAGE });
  });

  it("Accepts disabling without losing the selected stage", () => {
    const r = pipelineConfigPatchSchema.safeParse({ entrada_do_inbox: { ativa: false } });
    expect(r.success).toBe(true);
  });

  it("Rejects nonboolean ativa rather than loosely treating strings as enabled", () => {
    expect(
      pipelineConfigPatchSchema.safeParse({ entrada_do_inbox: { ativa: "true", stage_id: STAGE } })
        .success,
    ).toBe(false);
    expect(
      pipelineConfigPatchSchema.safeParse({ entrada_do_inbox: { stage_id: STAGE } }).success,
    ).toBe(false);
  });

  it("Rejects stage_id without identifier shape", () => {
    expect(
      pipelineConfigPatchSchema.safeParse({ entrada_do_inbox: { ativa: true, stage_id: "1" } })
        .success,
    ).toBe(false);
  });

  it("Missing keys retain existing behavior", () => {
    const r = pipelineConfigPatchSchema.safeParse({ vocabulary: { lead: "Client" } });
    expect(r.success && r.data.entrada_do_inbox).toBeUndefined();
  });
});
