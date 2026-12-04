import { beforeEach, describe, expect, it, vi } from "vitest";

const pipeline = "ffffffff-0000-4000-8000-00000000000f";
const OTHER_PIPELINE = "eeeeeeee-0000-4000-8000-00000000000e";
const ORG = "22222222-2222-4222-8222-222222222222";

const h = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  regras: [] as Array<{ name: string; trigger_config: unknown }>,
  filtrosDasRegras: [] as Array<[string, unknown]>,
  gravou: null as unknown,
  idioma: "pt-BR",
  /** The ROW organization and the saving user's role — rejection cases vary these. */
  orgDaFila: "22222222-2222-4222-8222-222222222222",
  papel: "admin" as "admin" | "manager" | "agent" | "viewer",
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/impersonate/support", () => ({ supportWriteError: () => null }));
vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: async () => ({
    id: "11111111-1111-4111-8111-111111111111",
    is_platform_admin: false,
    platform_admin_scope: null,
    support: null,
    idioma: h.idioma,
  }),
  resolveActiveOrg: async () => ({ orgId: ORG, role: h.papel }),
  isMfaOutstanding: async () => false,
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => {
      const chain: Record<string, unknown> = {};
      if (table === "crm_pipelines") {
        chain.select = () => chain;
        chain.eq = () => chain;
        chain.maybeSingle = async () => ({
          data: { vocabulary: {}, settings: h.settings, organization_id: h.orgDaFila },
          error: null,
        });
        chain.update = (payload: unknown) => {
          h.gravou = payload;
          return { eq: async () => ({ error: null }) };
        };
        return chain;
      }
      expect(table).toBe("automation_rules");
      // The stub applies filters for real: a rule from another org, a disabled rule,
      // or a different trigger disappears only if the route requests it.
      chain.select = () => chain;
      chain.eq = (column: string, value: unknown) => {
        h.filtrosDasRegras.push([column, value]);
        return chain;
      };
      chain.then = (resolve: (r: unknown) => unknown) => {
        const rows = h.regras.filter((r) =>
          h.filtrosDasRegras.every(
            ([column, value]) => (r as Record<string, unknown>)[column] === value,
          ),
        );
        return Promise.resolve({ data: rows, error: null }).then(resolve);
      };
      return chain;
    },
  }),
}));

import { updatePipelineConfig } from "./updatePipelineConfig";

function rule(name: string, fieldKey: string, extra: Record<string, unknown> = {}) {
  return {
    name,
    organization_id: ORG,
    is_active: true,
    trigger_event: "lead.date_field_due",
    trigger_config: { pipeline_id: pipeline, campo: fieldKey, dias: 3 },
    ...extra,
  };
}

const BIRTHDAY_DEAL = { key: "nascimento", label: "Nascimento", type: "date" as const };
const BIRTHDAY_CONTACT = { ...BIRTHDAY_DEAL, escopo: "contato" as const };

beforeEach(() => {
  h.settings = { fields: [BIRTHDAY_DEAL] };
  h.regras = [];
  h.filtrosDasRegras = [];
  h.gravou = null;
  h.idioma = "pt-BR";
  h.orgDaFila = ORG;
  h.papel = "admin";
});

describe("updatePipelineConfig — the field that becomes Contact and the date trigger", () => {
  it("rejects when an ACTIVE rule of the date trigger reads the field, and names the rule", async () => {
    h.regras = [rule("Parabéns", "nascimento")];

    const r = await updatePipelineConfig(pipeline, { fields: [BIRTHDAY_CONTACT] });

    expect(r).toEqual({
      ok: false,
      error:
        'The rule "Parabéns" uses, in the date trigger, a field you marked as Contact, and the trigger only reads deal fields: it would stop firing. Change the rule\'s field or turn it off first.',
    });
    expect(h.gravou).toBeNull();
    expect(h.filtrosDasRegras).toContainEqual(["organization_id", ORG]);
  });

  it("the rule name comes out as written, even with $& or $1", async () => {
    h.regras = [rule("Cupom R$& 10 $1", "nascimento")];

    const r = await updatePipelineConfig(pipeline, { fields: [BIRTHDAY_CONTACT] });

    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toContain('"Cupom R$& 10 $1"');
  });

  it("cites up to three rules and counts the rest, in the language of whoever saves", async () => {
    h.idioma = "es";
    h.regras = ["A", "B", "C", "D", "AND"].map((n) => rule(n, "nascimento"));

    const r = await updatePipelineConfig(pipeline, { fields: [BIRTHDAY_CONTACT] });

    expect(r).toEqual({
      ok: false,
      error:
        'Las reglas "A", "B", "C" y 2 más usan en el disparador por fecha un campo que marcaste como Contacto, y el disparador solo lee campos del negocio: dejarían de dispararse. Cambia el campo de las reglas o desactívalas antes.',
    });
    expect(h.gravou).toBeNull();
  });

  it("accepts when the rule is disabled, belongs to another org, or belongs to another pipeline", async () => {
    h.regras = [
      rule("Off", "nascimento", { is_active: false }),
      rule("Outra org", "nascimento", { organization_id: "99999999-9999-4999-8999-999999999999" }),
      rule("Outro funil", "nascimento", {
        trigger_config: { pipeline_id: OTHER_PIPELINE, campo: "nascimento", dias: 3 },
      }),
    ];

    expect(await updatePipelineConfig(pipeline, { fields: [BIRTHDAY_CONTACT] })).toEqual({
      ok: true,
    });
    expect(h.gravou).not.toBeNull();
  });

  it("accepts marking as Contact a field no rule reads", async () => {
    h.regras = [rule("Entrega", "entrega")];

    expect(await updatePipelineConfig(pipeline, { fields: [BIRTHDAY_CONTACT] })).toEqual({
      ok: true,
    });
    expect(h.gravou).not.toBeNull();
  });

  it("accepts saving with the field still on the Deal, even with an active rule on the key", async () => {
    // Common case: the birthday rule works and someone only changes the vocabulary.
    // Rejecting here would block the Funnels screen for every org with a rule.
    h.regras = [rule("Parabéns", "nascimento")];

    expect(await updatePipelineConfig(pipeline, { fields: [BIRTHDAY_DEAL] })).toEqual({
      ok: true,
    });
    expect(h.gravou).not.toBeNull();
  });

  it("accepts changing from Contact to Deal, even with an active rule on the key", async () => {
    h.settings = { fields: [BIRTHDAY_CONTACT] };
    h.regras = [rule("Parabéns", "nascimento")];

    expect(await updatePipelineConfig(pipeline, { fields: [BIRTHDAY_DEAL] })).toEqual({
      ok: true,
    });
    expect(h.gravou).not.toBeNull();
  });

  it("a field that was ALREADY on the Contact is not rejected again when saving something else", async () => {
    h.settings = { fields: [BIRTHDAY_CONTACT] };
    h.regras = [rule("Antiga", "nascimento")];

    expect(await updatePipelineConfig(pipeline, { fields: [BIRTHDAY_CONTACT] })).toEqual({
      ok: true,
    });
  });
});

describe("updatePipelineConfig — Inbox entry per pipeline (#3011)", () => {
  const STAGE = "aaaaaaaa-1111-4111-8111-111111111111";

  it("saves the declared stage in the pipeline settings, preserving the other keys", async () => {
    h.settings = { lost_reasons: ["Price"], entrada_do_inbox: { ativa: false } };

    const r = await updatePipelineConfig(pipeline, {
      entrada_do_inbox: { ativa: true, stage_id: STAGE },
    });

    expect(r).toEqual({ ok: true });
    const saved = h.gravou as { settings: Record<string, unknown> };
    expect(saved.settings.entrada_do_inbox).toEqual({ ativa: true, stage_id: STAGE });
    // Existing data stays: the writer merges instead of replacing the jsonb.
    expect(saved.settings.lost_reasons).toEqual(["Price"]);
  });

  it("turning the key off keeps the chosen stage — turning it back on does not force choosing again", async () => {
    h.settings = { entrada_do_inbox: { ativa: true, stage_id: STAGE } };

    const r = await updatePipelineConfig(pipeline, {
      entrada_do_inbox: { ativa: false, stage_id: STAGE },
    });

    expect(r).toEqual({ ok: true });
    const saved = h.gravou as { settings: Record<string, unknown> };
    expect(saved.settings.entrada_do_inbox).toEqual({ ativa: false, stage_id: STAGE });
  });

  it("saving something else does NOT touch the already configured Inbox entry", async () => {
    h.settings = { entrada_do_inbox: { ativa: true, stage_id: STAGE } };

    const r = await updatePipelineConfig(pipeline, { reabertura: "novo_negocio" });

    expect(r).toEqual({ ok: true });
    const saved = h.gravou as { settings: Record<string, unknown> };
    expect(saved.settings.entrada_do_inbox).toEqual({ ativa: true, stage_id: STAGE });
    expect(saved.settings.reabertura).toBe("novo_negocio");
  });

  it("rejects a stage without an identifier shape before saving", async () => {
    const r = await updatePipelineConfig(pipeline, {
      entrada_do_inbox: { ativa: true, stage_id: "primeira" },
    });

    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toBe("validation_failed");
    expect(h.gravou, "nada foi gravado").toBeNull();
  });

  it("rejects the key turned on without a boolean — the reader only accepts the explicit `true`", async () => {
    const patch = {
      entrada_do_inbox: { ativa: "sim", stage_id: STAGE },
    } as unknown as Parameters<typeof updatePipelineConfig>[1];

    const r = await updatePipelineConfig(pipeline, patch);

    expect(r.ok).toBe(false);
    expect(h.gravou).toBeNull();
  });
});

describe("updatePipelineConfig — hiding old closed deals on the board (#2995)", () => {
  it("saves the days in the pipeline settings, preserving what was already there", async () => {
    expect(await updatePipelineConfig(pipeline, { ocultar_encerrados_dias: 15 })).toEqual({
      ok: true,
    });

    expect(h.gravou).toMatchObject({
      settings: { ...h.settings, ocultar_encerrados_dias: 15 },
    });
  });

  it("turning it off saves 0 — the old number cannot stay on the row", async () => {
    h.settings = { fields: [BIRTHDAY_DEAL], ocultar_encerrados_dias: 45 };

    expect(await updatePipelineConfig(pipeline, { ocultar_encerrados_dias: 0 })).toEqual({ ok: true });

    expect(h.gravou).toMatchObject({ settings: { ocultar_encerrados_dias: 0 } });
  });

  it("days out of range are rejected by the schema, without saving anything", async () => {
    expect(await updatePipelineConfig(pipeline, { ocultar_encerrados_dias: -1 })).toMatchObject({
      ok: false,
      error: "validation_failed",
    });
    // Domain limit: ten years. Above that is a manually edited row, not the screen.
    expect(await updatePipelineConfig(pipeline, { ocultar_encerrados_dias: 3651 })).toMatchObject({
      ok: false,
      error: "validation_failed",
    });

    expect(h.gravou).toBeNull();
  });
});

describe("updatePipelineConfig — card shortcuts (#3487)", () => {
  const TURN_ON = { rotulo: "Turn on", icone: "telefone" as const, url: "tel:{{telefone}}" };

  it.each([
    "javascript:alert(document.cookie)",
    "data:text/html,<script>alert(1)</script>",
    "file:///etc/passwd",
    "vbscript:msgbox(1)",
  ])("rejects %j WITHOUT saving anything", async (url) => {
    const r = await updatePipelineConfig(pipeline, {
      atalhos: [{ rotulo: "Armadilha", icone: "link", url }],
    });
    expect(r).toMatchObject({ ok: false, error: "validation_failed" });
    // What distinguishes "rejected" from "rejected after writing".
    expect(h.gravou).toBeNull();
  });

  it.each(["https://{{lead.site}}/pedido", "https://erp.exemplo.com{{lead.x}}/p"])(
    "rejects a placeholder in the domain (%j) WITHOUT saving anything",
    async (url) => {
      const r = await updatePipelineConfig(pipeline, {
        atalhos: [{ rotulo: "Pedido", icone: "link", url }],
      });
      expect(r).toMatchObject({ ok: false, error: "validation_failed" });
      expect(h.gravou).toBeNull();
    },
  );

  it("saves the three allowed schemes in the pipeline settings", async () => {
    const shortcuts = [
      TURN_ON,
      {
        rotulo: "Tirar pedido",
        icone: "carrinho" as const,
        url: "https://pedidos.exemplo.com/?cliente={{erp_id}}",
      },
      { rotulo: "Central", icone: "link" as const, url: "http://intranet.exemplo.com/" },
    ];
    expect(await updatePipelineConfig(pipeline, { atalhos: shortcuts })).toEqual({ ok: true });
    expect(h.gravou).toMatchObject({ settings: { atalhos: shortcuts } });
    // Existing settings stay: the action merges instead of replacing.
    expect((h.gravou as { settings: Record<string, unknown> }).settings.fields).toEqual(
      h.settings.fields,
    );
  });

  it("an empty list saves `[]` — that is how the button leaves the card", async () => {
    h.settings = { fields: [BIRTHDAY_DEAL], atalhos: [TURN_ON] };
    expect(await updatePipelineConfig(pipeline, { atalhos: [] })).toEqual({ ok: true });
    expect((h.gravou as { settings: Record<string, unknown> }).settings.atalhos).toEqual([]);
  });

  it("a patch without the key does not touch what is saved", async () => {
    h.settings = { fields: [BIRTHDAY_DEAL], atalhos: [TURN_ON] };
    expect(await updatePipelineConfig(pipeline, { won_reason_required: true })).toEqual({ ok: true });
    expect((h.gravou as { settings: Record<string, unknown> }).settings.atalhos).toEqual([TURN_ON]);
  });

  it("rejects more than six shortcuts and an icon outside the catalog", async () => {
    const seven = Array.from({ length: 7 }, (_, i) => ({ ...TURN_ON, rotulo: `A${i}` }));
    expect(await updatePipelineConfig(pipeline, { atalhos: seven })).toMatchObject({
      ok: false,
      error: "validation_failed",
    });
    expect(
      await updatePipelineConfig(pipeline, {
        // `foguete` is not in ICONES_DE_ATALHO: the list is fixed by the design system.
        atalhos: [{ rotulo: "Open", icone: "foguete" as never, url: "https://x.exemplo.com/" }],
      }),
    ).toMatchObject({ ok: false, error: "validation_failed" });
    expect(h.gravou).toBeNull();
  });
});

describe("updatePipelineConfig — the window for a lost deal that comes back (#4076)", () => {
  it("saves the days in the pipeline settings, preserving what was already there", async () => {
    expect(await updatePipelineConfig(pipeline, { reabrir_perdido_dias: 30 })).toEqual({ ok: true });

    expect(h.gravou).toMatchObject({
      settings: { ...h.settings, reabrir_perdido_dias: 30 },
    });
  });

  it("turning it off saves 0 — the old window cannot stay on the row", async () => {
    h.settings = { fields: [BIRTHDAY_DEAL], reabrir_perdido_dias: 30 };

    expect(await updatePipelineConfig(pipeline, { reabrir_perdido_dias: 0 })).toEqual({ ok: true });

    expect(h.gravou).toMatchObject({ settings: { reabrir_perdido_dias: 0 } });
  });

  it("a window out of range is rejected by the schema, without saving anything", async () => {
    expect(await updatePipelineConfig(pipeline, { reabrir_perdido_dias: -1 })).toMatchObject({
      ok: false,
      error: "validation_failed",
    });
    expect(await updatePipelineConfig(pipeline, { reabrir_perdido_dias: 3651 })).toMatchObject({
      ok: false,
      error: "validation_failed",
    });

    expect(h.gravou).toBeNull();
  });
});

describe("updatePipelineConfig — the order of the pipeline fields (#4043)", () => {
  const AEREO = { key: "aereo", label: "Aéreo", type: "text" as const };
  const INSURANCE = { key: "seguro", label: "Seguro", type: "text" as const };

  it("saves the list in the received order, without normalizing or truncating", async () => {
    h.settings = { fields: [BIRTHDAY_DEAL], lost_reasons: ["Price"] };

    expect(await updatePipelineConfig(pipeline, { fields: [INSURANCE, AEREO] })).toEqual({ ok: true });

    // Other settings keys remain intact: reordering sends only `fields`.
    expect(h.gravou).toMatchObject({
      settings: { fields: [INSURANCE, AEREO], lost_reasons: ["Price"] },
    });
    const saved = (h.gravou as { settings: { fields: Array<{ key: string }> } }).settings.fields;
    expect(saved.map((c) => c.key)).toEqual(["seguro", "aereo"]);
  });

  it("rejects a repeated key — the list would stop describing an order", async () => {
    expect(await updatePipelineConfig(pipeline, { fields: [AEREO, INSURANCE, AEREO] })).toMatchObject({
      ok: false,
      error: "validation_failed",
    });

    expect(h.gravou).toBeNull();
  });

  it("another organization stays intact: the rejection comes before any write", async () => {
    h.orgDaFila = "99999999-9999-4999-8999-999999999999";

    expect(await updatePipelineConfig(pipeline, { fields: [INSURANCE, AEREO] })).toEqual({
      ok: false,
      error: "forbidden_tenant",
    });

    expect(h.gravou).toBeNull();
  });

  it("a role without permission to edit the pipeline gets a NAMED rejection", async () => {
    h.papel = "agent";

    expect(await updatePipelineConfig(pipeline, { fields: [INSURANCE, AEREO] })).toEqual({
      ok: false,
      error: "forbidden_role",
    });

    expect(h.gravou).toBeNull();
  });
});
