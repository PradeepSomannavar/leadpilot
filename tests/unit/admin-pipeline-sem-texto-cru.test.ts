import { beforeEach, describe, expect, it, vi } from "vitest";

const ORG = "33333333-3333-4333-8333-333333333333";
const PIPELINE = "ffffffff-0000-4000-8000-00000000000f";

const ERROR_OF_READING = {
  code: "42501",
  message: 'permission denied for table "crm_pipelines"',
  details: null,
  hint: null,
};

const ERROR_OF_RECORDING = {
  code: "23514",
  message: 'new row for relation "crm_pipelines" violates check constraint "crm_pipelines_settings_check"',
  details: null,
  hint: null,
};

const h = vi.hoisted(() => ({
  erroDaLeitura: null as { code: string; message: string } | null,
  erroDaGravacao: null as { code: string; message: string } | null,
  gravacoes: 0,
}));

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/impersonate/support", () => ({ supportWriteError: () => null }));
vi.mock("@/lib/auth/pode-administrar-empresa", () => ({ podeAdministrarEmpresa: () => true }));

vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: async () => ({ id: "22222222-2222-4222-8222-222222222222", idioma: "pt-BR", support: null }),
  resolveActiveOrg: async () => ({ orgId: ORG, role: "admin" }),
  mfaEmDivida: async () => false,
}));


vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: { vocabulary: null, settings: {}, organization_id: ORG },
            error: h.erroDaLeitura,
          }),
        }),
      }),
      update: (values: Record<string, unknown>) => ({
        eq: async () => {
          h.gravacoes += 1;
          void values;
          return { error: h.erroDaGravacao };
        },
      }),
    }),
  }),
}));

const VAZAMENTOS = ["error.message", "constraint", "relation", "violates"];

function withoutLeak(result: unknown, error: { message: string } | null) {
  const serializado = JSON.stringify(result);
  for (const prohibited of VAZAMENTOS) expect(serializado.toLowerCase()).not.toContain(prohibited);
  if (error) expect(serializado).not.toContain(error.message);
}

beforeEach(() => {
  h.erroDaLeitura = null;
  h.erroDaGravacao = null;
  h.gravacoes = 0;
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("updatePipelineConfig", () => {
  it("⭐ READ failure: permission phrase, without table name in toast", async () => {
    h.erroDaLeitura = ERROR_OF_READING;

    const { updatePipelineConfig } = await import("@/app/actions/settings/updatePipelineConfig");
    const r = await updatePipelineConfig(PIPELINE, {});

    expect(r.ok).toBe(false);
    if (r.ok) throw new Error("esperava recusa");
    expect(r.error).toBe("Your account doesn't have permission to save this setting.");
    withoutLeak(r, ERROR_OF_READING);

    const log = vi.mocked(console.error).mock.calls.map((c) => String(c[0])).join("\n");
    expect(log).toContain("crm_pipelines");
    expect(log).toContain(PIPELINE);
  });

  it("⭐ WRITE failure: CHECK violation falls into generic invalid value phrase", async () => {
    h.erroDaGravacao = ERROR_OF_RECORDING;

    const { updatePipelineConfig } = await import("@/app/actions/settings/updatePipelineConfig");
    const r = await updatePipelineConfig(PIPELINE, { vocabulary: { lead: "Contact" } });

    expect(r.ok).toBe(false);
    if (r.ok) throw new Error("esperava recusa");
    expect(r.error).toBe("One of the values sent isn't accepted by the server.");
    withoutLeak(r, ERROR_OF_RECORDING);
    expect(h.gravacoes).toBe(1);
  });

  it("the success path keeps returning `{ ok: true }`", async () => {
    const { updatePipelineConfig } = await import("@/app/actions/settings/updatePipelineConfig");
    const r = await updatePipelineConfig(PIPELINE, { vocabulary: { lead: "Contact" } });

    expect(r).toEqual({ ok: true });
    expect(h.gravacoes).toBe(1);
  });
});
