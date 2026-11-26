import { beforeEach, describe, expect, it, vi } from "vitest";

const deps = vi.hoisted(() => ({
  upsert: vi.fn(),
  audit: vi.fn(),
  escrita: vi.fn(),
  revalidar: vi.fn(),
  /** Rows returned by each table via `.eq("id", …)`/`.eq("organization_id", …)`. */
  orgs: new Map<string, { id: string; status: string; settings?: unknown }>(),
  bindings: [] as Array<Record<string, unknown>>,
  moldeAtual: null as string | null,
}));

// The action uses escritaDeAdminOuRecusa, which calls this helper.
vi.mock("@/lib/auth/requirePlatformAdmin", () => ({ requirePlatformAdminEscrita: () => deps.escrita() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/cache", () => ({ revalidatePath: deps.revalidar }));
vi.mock("@/lib/audit", () => ({ audit: deps.audit }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      if (table === "platform_settings") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: { molde_de_ia_org_id: deps.moldeAtual }, error: null }),
            }),
          }),
          upsert: deps.upsert,
        };
      }
      if (table === "organizations") {
        return {
          select: () => ({
            eq: (_c: string, id: string) => ({
              maybeSingle: async () => ({ data: deps.orgs.get(id) ?? null, error: null }),
            }),
          }),
        };
      }
      if (table === "ai_purpose_bindings") {
        return { select: () => ({ eq: async () => ({ data: deps.bindings, error: null }) }) };
      }
      throw new Error(`tabela inesperada: ${table}`);
    },
  }),
}));

import { EscritaDePlatformAdminNegada } from "@/lib/auth/recusa-de-escrita-de-admin";
import { updateMoldeDeIa } from "./updateMoldeDeIa";

const TEMPLATE = "5727bccd-60cc-4a2c-8979-9378cb204904";
const SUSPENDED = "11111111-1111-4111-8111-111111111111";
const PREVIOUS = "22222222-2222-4222-8222-222222222222";

beforeEach(() => {
  vi.clearAllMocks();
  deps.upsert.mockResolvedValue({ error: null });
  deps.escrita.mockResolvedValue({ user: { id: "eu" } });
  deps.moldeAtual = PREVIOUS;
  deps.orgs.clear();
  deps.orgs.set(TEMPLATE, {
    id: TEMPLATE,
    status: "active",
    settings: { llm: { provider: "anthropic", default_model: "claude-sonnet-5" } },
  });
  deps.orgs.set(SUSPENDED, { id: SUSPENDED, status: "suspended" });
  deps.bindings = [
    { purpose: "stage_classifier", provider: "anthropic", model_id: "claude-haiku-5-5", base_url: null, is_enabled: true },
    { purpose: "compaction", provider: "openai", model_id: "gpt-5.6-luna", base_url: null, is_enabled: true },
    { purpose: "flush", provider: "openai", model_id: "gpt-x", base_url: "https://gw.exemplo.test", is_enabled: true },
  ];
});

describe("updateMoldeDeIa", () => {
  it("choosing an active company saves ONLY the template column and returns what will be copied", async () => {
    const r = await updateMoldeDeIa({ molde_de_ia_org_id: TEMPLATE });
    expect(r).toEqual({
      ok: true,
      resumo: {
        funcoes: 2,
        deixadas: 1,
        modelos: [
          { provider: "anthropic", model_id: "claude-haiku-5-5", funcoes: 1 },
          { provider: "openai", model_id: "gpt-5.6-luna", funcoes: 1 },
        ],
        padrao: { provider: "anthropic", default_model: "claude-sonnet-5" },
      },
    });
    // Only the template column (and author): other installation choices on the
    // same row must not be overwritten by this screen.
    expect(deps.upsert).toHaveBeenCalledWith(
      { id: 1, molde_de_ia_org_id: TEMPLATE, updated_by: "eu" },
      { onConflict: "id" },
    );
  });

  it("audits the previous template, the new one, and how many functions it copies", async () => {
    await updateMoldeDeIa({ molde_de_ia_org_id: TEMPLATE });
    expect(deps.audit).toHaveBeenCalledTimes(1);
    expect(deps.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "platform.molde_de_ia_updated",
        actorUserId: "eu",
        resourceType: "platform_settings",
        metadata: {
          de: PREVIOUS,
          para: TEMPLATE,
          funcoes: 2,
          padrao: { provider: "anthropic", default_model: "claude-sonnet-5" },
        },
      }),
    );
    expect(deps.revalidar).toHaveBeenCalledWith("/admin/sistema");
  });

  it("'None' saves null — the previous behavior — and audits the change", async () => {
    expect(await updateMoldeDeIa({ molde_de_ia_org_id: null })).toEqual({ ok: true, resumo: null });
    expect(deps.upsert).toHaveBeenCalledWith(
      { id: 1, molde_de_ia_org_id: null, updated_by: "eu" },
      { onConflict: "id" },
    );
    expect(deps.audit).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: { de: PREVIOUS, para: null, funcoes: 0, padrao: null } }),
    );
  });

  it.each([
    ["suspended company", SUSPENDED],
    ["company that does not exist", "33333333-3333-4333-8333-333333333333"],
  ])("rejects %s as template, without saving or auditing", async (_case, id) => {
    expect(await updateMoldeDeIa({ molde_de_ia_org_id: id })).toEqual({ ok: false, error: "molde_invalido" });
    expect(deps.upsert).not.toHaveBeenCalled();
    expect(deps.audit).not.toHaveBeenCalled();
  });

  it("rejects an id that is not a uuid (Zod), without saving", async () => {
    expect(await updateMoldeDeIa({ molde_de_ia_org_id: "nao-e-uuid" })).toEqual({ ok: false, error: "invalid_input" });
    expect(deps.upsert).not.toHaveBeenCalled();
  });

  it("the database refused the write: returns write_failed and does not audit a change that did not happen", async () => {
    deps.upsert.mockResolvedValue({ error: { code: "42703", message: "column does not exist" } });
    expect(await updateMoldeDeIa({ molde_de_ia_org_id: TEMPLATE })).toEqual({ ok: false, error: "write_failed" });
    expect(deps.audit).not.toHaveBeenCalled();
  });

  it.each(["forbidden_scope", "mfa_required"] as const)(
    "a write rejection (%s) COMES BACK as a result and nothing is read, saved, or audited",
    async (codigo) => {
      deps.escrita.mockRejectedValue(new EscritaDePlatformAdminNegada(codigo));
      expect(await updateMoldeDeIa({ molde_de_ia_org_id: TEMPLATE })).toEqual({ ok: false, error: codigo });
      expect(deps.upsert).not.toHaveBeenCalled();
      expect(deps.audit).not.toHaveBeenCalled();
    },
  );
});
