import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as ModuloDeTranscricao from "@/lib/messaging/media/transcription";

const downloadMock = vi.fn();
const llmCallsInsertMock = vi.fn();
const factoryMock = vi.fn(() => "modelo-de-mentira");
const transcribeDoSvcMock = vi.fn(async () => "transcrição de mentira");

const dns = vi.hoisted(() => ({ resposta: [] as Array<{ address: string; family: number }> }));
vi.mock("node:dns/promises", () => {
  const lookup = vi.fn(async () => dns.resposta);
  return { lookup, default: { lookup } };
});

const BINDING = {
  provider: "anthropic",
  model_id: "claude-haiku-4-5",
  credential_id: "cred-1",
  base_url: null as string | null,
};
let bindingOfTime: typeof BINDING | null = BINDING;

let rowOfMessage = {
  id: "msg1",
  organization_id: "org1",
  type: "image" as string,
  media_mime: "image/jpeg",
  media_storage_path: "org1/conv1/msg1.jpg",
  media_derived_status: null as string | null,
};

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const rowLocal =
        table === "ai_purpose_bindings" ? bindingOfTime : table === "agent_inbox_items" ? null : rowOfMessage;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const terminais: any = {
        maybeSingle: async () => ({ data: rowLocal, error: null }),
        insert: async (row: Record<string, unknown>) => {
          if (table === "llm_calls") llmCallsInsertMock(row);
          if (table === "agent_inbox_items") noticeInsertMock(row);
          return { error: null };
        },
        update: () => ({ eq: () => ({ eq: async () => ({ error: null }) }) }),
      };
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const chain: any = new Proxy(terminais, {
        get: (target, prop) => (prop in target ? target[prop as keyof typeof target] : () => chain),
      });
      return chain;
    },
    storage: { from: () => ({ download: downloadMock }) },
  }),
}));

vi.mock("@/lib/messaging/media/derive", () => ({
  deriveMediaText: vi.fn(async () => "derivado de mentira"),
}));



const budget = vi.hoisted(() => ({
  daConfig: { modo: "off", tetoCents: 0, efetivoEm: null, limiarPct: 80 } as Record<string, unknown>,
}));
const CEILING_EXCEEDED = {
  teto: 1000,
  modo: "bloquear",
  efetivo_em: new Date("2026-01-01T00:00:00Z"),
  limiar_pct: 80,
  gasto: "1500",
  avisado_antes: true,
};
const poolQueryMock = vi.fn(async (sql: string) => ({
  rows: sql.includes("fn_gasto_de_ia_do_mes") ? [CEILING_EXCEEDED] : [],
}));
vi.mock("@/lib/agent-engine/db/pool", () => ({
  createPool: () => ({ query: poolQueryMock }),
}));

const credential = vi.hoisted(() => ({
  origemDaChave: "credencial_da_organizacao" as "credencial_da_organizacao" | "chave_da_instalacao",

  conversaGoogle: null as string | null,
}));
vi.mock("@/lib/agent-engine/edge/llm/credentials", () => ({
  resolveOrgLlmConfig: vi.fn(async (db: unknown, cfg: unknown, org: string, override?: { provider?: string }) => {
    if (credential.conversaGoogle && override?.provider === "openai") throw new Error("sem credencial openai");
    return {
      provider: credential.conversaGoogle ? "google" : "anthropic",
      apiKey: "chave-do-binding",
      origemDaChave: credential.origemDaChave,
      defaultModel: credential.conversaGoogle ?? "claude-haiku-4-5",
      params: {},
      enabledModels: [],
      orcamento: budget.daConfig,
      orcamentoIndisponivelPorque: null,
    };
  }),
}));

vi.mock("@/lib/agent-engine/edge/llm/providers", () => ({
  createDefaultRegistry: () => ({
    anthropic: factoryMock,
    openai: factoryMock,
    openrouter: factoryMock,
    google: factoryMock,
  }),


  OPENROUTER_ENDPOINT: "https://openrouter.ai/api/v1",
  openRouterAttributionHeaders: () => undefined,
}));

vi.mock("@/lib/ai/points/capability-in-effective", () => ({
  effectiveVision: vi.fn(async () => ({ enxerga: true, sabemos: true })),
}));

vi.mock("ai", () => ({
  generateText: vi.fn(async () => ({
    text: "descrição de mentira",
    usage: {
      inputTokens: 1200,
      outputTokens: 40,
      inputTokenDetails: { noCacheTokens: 1200, cacheReadTokens: 0, cacheWriteTokens: 0 },
    },
  })),
}));

vi.mock("@/lib/messaging/media/transcription", async (importOriginal) => ({
  ...(await importOriginal<typeof ModuloDeTranscricao>()),
  apiTranscriptionProvider: () => ({ transcribe: transcribeDoSvcMock }),
}));

const transcriptionDoEnv = vi.hoisted(() => ({ apiKey: "", baseUrl: "" }));
vi.mock("@/lib/env", async (importOriginal) => {
  const real = await importOriginal<{ env: Env }>();
  return {
    env: {
      ...real.env,
      get TRANSCRIPTION_API_KEY() {
        return transcriptionDoEnv.apiKey;
      },
      get TRANSCRIPTION_BASE_URL() {
        return transcriptionDoEnv.baseUrl;
      },
      AI_BUDGET_ENFORCEMENT: "on",
      TRANSCRIPTION_MODEL: "",
      TRANSCRIPTION_LANGUAGES: "",
      IA_DESTINOS_INTERNOS_PERMITIDOS: "",
    },
  };
});

import { deriveMessageMedia, UNREAD_MARKER as MARCADOR_NAO_LIDA } from "@/workers/media-derive-worker";
import { forgetInternalDestinations } from "@/lib/automation/internal-destinations-authorized";
import { AUDIO_TRANSCRIPTION_POINT, IMAGE_VISION_POINT } from "@/lib/ai/points/record";
import { deriveMediaText, type DeriveDeps } from "@/lib/messaging/media/derive";
import { generateText } from "ai";
import type { Env } from "@/lib/env";

const noticeInsertMock = vi.fn();

function eventRow() {
  return {
    id: "ev1",
    organization_id: "org1",
    event_type: "media.derive_requested",
    entity_kind: "message",
    entity_id: "msg1",
    payload: { message_id: "msg1" },
    metadata: {},
    consumed_by: [],
    attempts: 0,
  };
}

function depsOfCall(): DeriveDeps {
  const deps = vi.mocked(deriveMediaText).mock.calls[0]?.[3];
  if (!deps) throw new Error("deriveMediaText não recebeu deps: a derivação parou antes");
  return deps;
}

function armCeiling(): void {
  budget.daConfig = {
    modo: "bloquear",
    tetoCents: 1000,
    efetivoEm: new Date("2026-01-01T00:00:00Z"),
    limiarPct: 80,
  };
}


function statementsDoGate(excerpt: string): Array<{ sql: string; params: unknown[] }> {
  return poolQueryMock.mock.calls
    .map((c) => ({ sql: String(c[0]), params: (c as unknown as [string, unknown[]])[1] ?? [] }))
    .filter((q) => q.sql.includes(excerpt));
}

beforeEach(() => {
  vi.clearAllMocks();
  forgetInternalDestinations();
  dns.resposta = [{ address: "93.184.216.34", family: 4 }];
  credential.origemDaChave = "credencial_da_organizacao";
  credential.conversaGoogle = null;
  budget.daConfig = { modo: "off", tetoCents: 0, efetivoEm: null, limiarPct: 80 };
  bindingOfTime = BINDING;
  transcriptionDoEnv.apiKey = "";
  transcriptionDoEnv.baseUrl = "";
  rowOfMessage = {
    id: "msg1",
    organization_id: "org1",
    type: "image",
    media_mime: "image/jpeg",
    media_storage_path: "org1/conv1/msg1.jpg",
    media_derived_status: null,
  };
  downloadMock.mockResolvedValue({ data: { arrayBuffer: async () => new ArrayBuffer(8) }, error: null });
});

describe("the image vision respects the spending ceiling", () => {
  it("roof reinforced and burst: the photo doesn't come out, the media remains unread and the Center says why", async () => {
    armCeiling();

    await deriveMessageMedia(eventRow());
    const text = await depsOfCall().describeImage(Buffer.from("jpeg"), "image/jpeg");

    expect(text).toBe(MARCADOR_NAO_LIDA);
    expect(generateText).not.toHaveBeenCalled();
    expect(factoryMock).not.toHaveBeenCalled();

    expect(llmCallsInsertMock).not.toHaveBeenCalled();

    expect(noticeInsertMock).toHaveBeenCalledTimes(1);
    const notice = noticeInsertMock.mock.calls[0]![0] as Record<string, string>;
    expect(notice.kind).toBe("midia_nao_lida");
    expect(notice.body).toContain("this month's AI spending limit was reached and the AI is set to stop at it, so the photo wasn't sent to the provider");
    expect(notice.body).toContain("To fix it, raise the limit or turn off the stop in AI Usage › Budget.");
    expect(notice.body).not.toContain("Agente de IA → Provedores");
  });

  it("the refusal leaves the same seam trail: budget_exceeded in Central and budget_exceeded in Executions", async () => {
    armCeiling();

    await deriveMessageMedia(eventRow());
    await depsOfCall().describeImage(Buffer.from("jpeg"), "image/jpeg");

    expect(statementsDoGate("fn_gasto_de_ia_do_mes")).toHaveLength(1);
    expect(statementsDoGate("'budget_exceeded', 'critical'")).toHaveLength(1);
    const [refusal] = statementsDoGate("insert into llm_calls");
    expect(refusal).toBeDefined();
    expect(refusal!.params).toEqual(
      expect.arrayContaining(["org1", IMAGE_VISION_POINT, "anthropic", "claude-haiku-4-5", "orcamento_esgotado"]),
    );
  });

  it("Without a roof, the vision remains the same and the gate doesn't even consult the bank", async () => {
    await deriveMessageMedia(eventRow());
    const text = await depsOfCall().describeImage(Buffer.from("jpeg"), "image/jpeg");

    expect(text).toBe("descrição de mentira");
    expect(generateText).toHaveBeenCalledTimes(1);
    expect(poolQueryMock).not.toHaveBeenCalled();
    expect(noticeInsertMock).not.toHaveBeenCalled();
  });

  it("step 4 of the transcript (organization model) is paid LLM: with the roof blown the audio does not come out", async () => {
    armCeiling();
    credential.conversaGoogle = "gemini-2.5-flash";
    bindingOfTime = null;
    rowOfMessage = { ...rowOfMessage, type: "audio", media_mime: "audio/ogg", media_storage_path: "org1/conv1/msg1.ogg" };

    await deriveMessageMedia(eventRow());
    const text = await depsOfCall().transcriber.transcribe(Buffer.from("ogg"), "audio/ogg");

    expect(text).toBe(MARCADOR_NAO_LIDA);
    expect(generateText).not.toHaveBeenCalled();
    expect(factoryMock).not.toHaveBeenCalled();
    expect(transcribeDoSvcMock).not.toHaveBeenCalled();
    expect(llmCallsInsertMock).not.toHaveBeenCalled();
    const [refusal] = statementsDoGate("insert into llm_calls");
    expect(refusal!.params).toEqual(
      expect.arrayContaining(["org1", AUDIO_TRANSCRIPTION_POINT, "google", "gemini-2.5-flash", "orcamento_esgotado"]),
    );
    expect(noticeInsertMock).toHaveBeenCalledTimes(1);
    const notice = noticeInsertMock.mock.calls[0]![0] as Record<string, string>;
    expect(notice.kind).toBe("midia_nao_lida");
    expect(notice.title).toContain("audio");
    expect(notice.body).toContain("o áudio não foi enviado ao provedor");
    expect(notice.body).toContain("Uso de IA › Orçamento");
  });

  it("step 4 without a roof remains the same: the audio goes to the model", async () => {
    credential.conversaGoogle = "gemini-2.5-flash";
    bindingOfTime = null;
    rowOfMessage = { ...rowOfMessage, type: "audio", media_mime: "audio/ogg", media_storage_path: "org1/conv1/msg1.ogg" };

    await deriveMessageMedia(eventRow());
    const text = await depsOfCall().transcriber.transcribe(Buffer.from("ogg"), "audio/ogg");

    expect(text).toBe("descrição de mentira");
    expect(generateText).toHaveBeenCalledTimes(1);
    expect(noticeInsertMock).not.toHaveBeenCalled();
  });

  it("steps 1 and 2 of the transcription are outside the gate: with the ceiling blown the audio still becomes text", async () => {
    armCeiling();
    rowOfMessage = { ...rowOfMessage, type: "audio", media_mime: "audio/ogg", media_storage_path: "org1/conv1/msg1.ogg" };

    await deriveMessageMedia(eventRow());
    const text = await depsOfCall().transcriber.transcribe(Buffer.from("ogg"), "audio/ogg");

    expect(text).toBe("transcrição de mentira");
    expect(transcribeDoSvcMock).toHaveBeenCalledTimes(1);
    expect(statementsDoGate("fn_gasto_de_ia_do_mes")).toHaveLength(0);
  });
});
