import { describe, expect, it, vi, beforeEach } from "vitest";

const { resolveOrgLlmConfigMock, aplicarOrcamentoMock: applyBudgetMock, chaveDaTelaMock: keyOfScreenMock } = vi.hoisted(() => ({
  resolveOrgLlmConfigMock: vi.fn(),
  aplicarOrcamentoMock: vi.fn(),
  chaveDaTelaMock: vi.fn(),
}));

vi.mock("@/lib/instalacao/comportamento", () => ({ chaveDeOrcamentoDaInstalacao: keyOfScreenMock }));
vi.mock("@/lib/agent-engine/edge/llm/credentials", () => ({
  resolveOrgLlmConfig: resolveOrgLlmConfigMock,
}));
vi.mock("@/lib/agent-engine/edge/llm/run-model-call", () => ({
  aplicarOrcamento: applyBudgetMock,
  LlmBudgetExceededError: class LlmBudgetExceededError extends Error {
    constructor() {
      super("llm_budget_exceeded");
      this.name = "LlmBudgetExceededError";
    }
  },
}));

import { loadPublishedAgentConfigById } from "@/lib/agent-engine/agent/agent-config";
import { resolverVozDoTurno } from "@/lib/agent-engine/agent/voz-do-turno";

type Settings = Record<string, unknown> | null;


function poolByOrg(settingsByOrg: Record<string, Settings>) {
  const query = vi.fn(async (sqlLocal: string, params: unknown[]) => ({
    rows: [{ settings: settingsByOrg[String(params[0])] ?? null }],
  }));
  return { query } as never;
}

const base = {
  cfg: {},
  voiceNote: "server-convert" as const,
  vozEnabled: true,
  vozQuando: "sempre" as const,
  inboundType: null,
};

beforeEach(() => {
  resolveOrgLlmConfigMock.mockReset();
  resolveOrgLlmConfigMock.mockResolvedValue({ apiKey: "k-elevenlabs" });
  applyBudgetMock.mockReset();
  applyBudgetMock.mockResolvedValue(undefined);
  keyOfScreenMock.mockReset();
  keyOfScreenMock.mockImplementation((floor: string) => floor);
});

describe("voice per agent — legacy of the organization's voice", () => {
  it("agent WITHOUT his own voice uses that of the organization, byte by byte", async () => {
    const voiceIdOfOrg = "Voz-Da-Org_9X.y";
    const r = await resolverVozDoTurno({
      ...base,
      pool: poolByOrg({ "org-a": { voz: { voice_id: voiceIdOfOrg, model_id: "eleven_turbo_v2" } } }),
      tenantId: "org-a",
      vozVoiceId: null,
    });
    expect(r?.voiceId).toBe(voiceIdOfOrg);
    expect(r).toEqual({
      apiKey: "k-elevenlabs",
      voiceId: voiceIdOfOrg,
      modelId: "eleven_turbo_v2",
      formato: "mp3",
    });
  });

  it("backwards compatible: whoever does not pass `vozVoiceId` (old caller) has the SAME result as before", async () => {
    const withoutField = await resolverVozDoTurno({
      ...base,
      pool: poolByOrg({ "org-a": { voz: { voice_id: "voz-unica" } } }),
      tenantId: "org-a",
    });
    const withFieldNull = await resolverVozDoTurno({
      ...base,
      pool: poolByOrg({ "org-a": { voz: { voice_id: "voz-unica" } } }),
      tenantId: "org-a",
      vozVoiceId: null,
    });
    expect(withoutField).toEqual(withFieldNull);
    expect(withoutField?.voiceId).toBe("voz-unica");
  });

  it("The agent's own voice beats the organization's — without touching the organization's model_id", async () => {
    const r = await resolverVozDoTurno({
      ...base,
      pool: poolByOrg({ "org-a": { voz: { voice_id: "voz-da-org", model_id: "eleven_turbo_v2" } } }),
      tenantId: "org-a",
      vozVoiceId: "voz-do-leo",
    });
    expect(r?.voiceId).toBe("voz-do-leo");
    expect(r?.modelId).toBe("eleven_turbo_v2");
  });

  it("blank voice (only space) inherits instead of becoming an invalid id in ElevenLabs", async () => {
    const r = await resolverVozDoTurno({
      ...base,
      pool: poolByOrg({ "org-a": { voz: { voice_id: "voz-da-org" } } }),
      tenantId: "org-a",
      vozVoiceId: "   ",
    });
    expect(r?.voiceId).toBe("voz-da-org");
  });

  it("agent with its own voice speaks even when the ORGANIZATION never chose a voice", async () => {
    const r = await resolverVozDoTurno({
      ...base,
      pool: poolByOrg({ "org-a": { voz: {} } }),
      tenantId: "org-a",
      vozVoiceId: "voz-do-agente",
    });
    expect(r?.voiceId).toBe("voz-do-agente");
  });

  it("neither the organization nor the agent with voice: continues in text (null), as before", async () => {
    const r = await resolverVozDoTurno({
      ...base,
      pool: poolByOrg({ "org-a": { voz: {} } }),
      tenantId: "org-a",
      vozVoiceId: null,
    });
    expect(r).toBeNull();
  });
});

describe("voice per agent — isolation between companies", () => {
  const settings = {
    "org-a": { voz: { voice_id: "voz-da-org-a" } },
    "org-b": { voz: { voice_id: "voz-da-org-b" } },
  };

  it("the voice of another company's agent does not enter this company's shift", async () => {
    const ofOrg = await resolverVozDoTurno({
      ...base,
      pool: poolByOrg(settings),
      tenantId: "org-a",
      vozVoiceId: null,
    });
    const ofOrgB = await resolverVozDoTurno({
      ...base,
      pool: poolByOrg(settings),
      tenantId: "org-b",
      vozVoiceId: "voz-do-leo-da-b",
    });
    expect(ofOrg?.voiceId).toBe("voz-da-org-a");
    expect(ofOrgB?.voiceId).toBe("voz-do-leo-da-b");
    expect(ofOrg?.voiceId).not.toBe(ofOrgB?.voiceId);
  });

  it("reading the agent's config is scoped by organization: id of another company returns null", async () => {
    const select = rowDatabase({ config: { voz_voice_id: "voz-do-leo-da-b" } });
    const db = {
      query: vi.fn(async (sql: string, params: unknown[]) => {

        const [, agentId] = params as string[];
        const belongs = agentId === "agente-b" && params[0] === "org-b";
        return { rows: belongs ? [select] : [] };
      }),
    } as never;

    expect(await loadPublishedAgentConfigById(db, "org-a", "agente-b")).toBeNull();
    const ofOwn = await loadPublishedAgentConfigById(db, "org-b", "agente-b");
    expect(ofOwn?.vozVoiceId).toBe("voz-do-leo-da-b");
  });
});

describe("voice per agent — reading published config", () => {
  it("reads `config.voz_voice_id` from agent", async () => {
    const db = {
      query: vi.fn(async () => ({ rows: [rowDatabase({ config: { voz_voice_id: "voz-do-leo" } })] })),
    } as never;
    const cfg = await loadPublishedAgentConfigById(db, "org-a", "agente-a");
    expect(cfg?.vozVoiceId).toBe("voz-do-leo");
  });

  it("agent that never chose (missing key) returns null — inherits, does not break", async () => {
    const db = {
      query: vi.fn(async () => ({ rows: [rowDatabase({ config: { rag_top_k: 7 } })] })),
    } as never;
    const cfg = await loadPublishedAgentConfigById(db, "org-a", "agente-a");
    expect(cfg?.vozVoiceId).toBeNull();
  });
});


function rowDatabase(over: { config?: Record<string, unknown> | null } = {}) {
  return {
    operation_mode: "automatic",
    paused_at: null,
    operation_revision: "1",
    agent_id: "agente-a",
    version_id: "versao-1",
    agent_name: "Leo",
    system_prompt: "Você é o Leo, atendente da loja. Responda em pt-BR.",
    provider: "openai",
    model: "gpt-4o-mini",
    credential_id: null,
    max_steps: 10,
    history_message_window: 20,
    history_token_window: 8000,
    handoff_keywords: [],
    handoff_tool_enabled: true,
    handoff_legal_enabled: true,
    proposal_ai_draft_enabled: true,
    split_messages: false,
    split_max_chars: 600,
    inbound_debounce_ms: null,
    reply_min_interval_ms: null,
    multimodal_input: true,
    image_vision_enabled: true,
    cases_enabled: false,
    followup: null,
    tool_ids: [],
    active_kb_version_id: null,
    config: over.config === undefined ? null : over.config,
    operator_enabled: false,
    operator_model: null,
    operator_tool_ids: [],
    pipeline_ids: [],
    knowledge_source_ids: [],
    skill_names: null,
    trigger_config: null,
    version_created_by: null,
    agent_created_by: null,
    voz_enabled: true,
    voz_quando: "sempre",
  };
}
