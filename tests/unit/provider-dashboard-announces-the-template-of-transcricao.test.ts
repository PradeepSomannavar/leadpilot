import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type * as ModuloDeEnv from "@/lib/env";

import { requireRole } from "@/lib/auth/require-role";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

const transcriptionDoEnv = vi.hoisted(() => ({ apiKey: "", baseUrl: "", model: "" }));
vi.mock("@/lib/env", async (importOriginal) => {
  const real = await importOriginal<typeof ModuloDeEnv>();
  return {
    env: {
      ...real.env,
      get TRANSCRIPTION_API_KEY() {
        return transcriptionDoEnv.apiKey;
      },
      get TRANSCRIPTION_BASE_URL() {
        return transcriptionDoEnv.baseUrl;
      },
      get TRANSCRIPTION_MODEL() {
        return transcriptionDoEnv.model;
      },
      TRANSCRIPTION_LANGUAGES: "",
    },
  };
});


const database = vi.hoisted(() => ({
  lista: {} as Record<string, unknown[]>,
  unica: {} as Record<string, unknown>,
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => {
      const chain: Record<string, unknown> = {
        maybeSingle: async () => ({ data: database.unica[table] ?? null, error: null }),
        then: (ok: (v: unknown) => unknown, error: (e: unknown) => unknown) =>
          Promise.resolve({ data: database.lista[table] ?? [], error: null }).then(ok, error),
      };
      for (const m of ["select", "eq", "is", "not", "order", "limit"]) chain[m] = () => chain;
      return chain;
    },
  }),
}));

import { GET } from "@/app/api/v1/ai/providers/route";

type Point = { id: string; efetivo: { modelId: string | null } };

async function points(): Promise<Point[]> {
  const response = await GET();
  expect(response.status).toBe(200);
  return ((await response.json()) as { data: { pontos: Point[] } }).data.pontos;
}

function template(list: Point[], id: string): string | null {
  const point = list.find((p) => p.id === id);
  expect(point, `ponto ${id} sumiu do painel`).toBeDefined();
  return point!.efetivo.modelId;
}

beforeEach(() => {
  vi.clearAllMocks();
  database.lista = {};
  database.unica = {};
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: "actor", idioma: "pt-BR" },
    org: { orgId: "11111111-1111-4111-8111-111111111111", role: "admin" },
  } as unknown as Awaited<ReturnType<typeof requireRole>>);
});

afterEach(() => {
  vi.unstubAllEnvs();
});



function withTranscriptionInEnv(t: { model: string; apiKey?: string; baseUrl?: string }): void {
  transcriptionDoEnv.model = t.model;
  transcriptionDoEnv.apiKey = t.apiKey ?? "";
  transcriptionDoEnv.baseUrl = t.baseUrl ?? "";
  vi.stubEnv("OPENAI_API_KEY", "chave-openai-de-controle");
}

describe("GET /api/v1/ai/providers — current transcription template", () => {
  it("without TRANSCRIPTION_MODEL, announces whisper-1 — the usual", async () => {
    withTranscriptionInEnv({ model: "" });
    expect(template(await points(), "transcricao_de_audio")).toBe("whisper-1");
  });

  it("with TRANSCRIPTION_MODEL, announces the .env model — and only at the transcription point", async () => {
    withTranscriptionInEnv({ model: "gpt-transcribe" });
    const list = await points();
    expect(template(list, "transcricao_de_audio")).toBe("gpt-transcribe");
    const other = list.filter((p) => p.id !== "transcricao_de_audio");
    expect(other.length).toBeGreaterThan(0);
    expect(other.map((p) => p.efetivo.modelId)).not.toContain("gpt-transcribe");
  });

  it("model from another service (BASE_URL without API_KEY) is not the one that runs: announces whisper-1", async () => {
    withTranscriptionInEnv({ model: "whisper-large-v3", baseUrl: "https://api.groq.com/openai/v1" });
    expect(template(await points(), "transcricao_de_audio")).toBe("whisper-1");
  });
});

describe("GET /api/v1/ai/providers — the organization of #2190 (Gemini, without OpenAI)", () => {
  it("announces the organization's conversation model, not whisper-1", async () => {

    transcriptionDoEnv.model = "";
    transcriptionDoEnv.apiKey = "";
    transcriptionDoEnv.baseUrl = "";
    vi.stubEnv("OPENAI_API_KEY", "");
    database.lista.ai_provider_credentials = [
      { id: "cred-g", provider: "google", validated_at: "2026-10-01T00:00:00Z", is_active: true },
    ];
    database.unica.organizations = {
      settings: { llm: { provider: "google", default_model: "gemini-3.5-flash" } },
    };

    const list = (await (await GET()).json()) as {
      data: { pontos: { id: string; efetivo: { provider: string; modelId: string | null } }[] };
    };
    const point = list.data.pontos.find((p) => p.id === "transcricao_de_audio");
    expect(point, "ponto transcricao_de_audio sumiu do painel").toBeDefined();


    expect(point!.efetivo.modelId).toBe("gemini-3.5-flash");
    expect(point!.efetivo.provider).toBe("google");
  });
});
