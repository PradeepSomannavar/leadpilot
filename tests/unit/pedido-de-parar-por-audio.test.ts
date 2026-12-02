import { beforeEach, describe, expect, it, vi } from "vitest";

const { decidirNoPontoMock: decideInPointMock, reagirMock: reactMock } = vi.hoisted(() => ({
  decidirNoPontoMock: vi.fn(),
  reagirMock: vi.fn(async () => undefined),
}));

const H = vi.hoisted(() => ({ transcricao: "" }));

vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => createAdmin() }));
vi.mock("@/lib/escalacao/handoff-tecnico", () => ({ reagirAConclusaoDeDerivacao: reactMock }));
vi.mock("@/lib/messaging/media/derive", () => ({ deriveMediaText: vi.fn(async () => H.transcricao) }));
vi.mock("@/lib/agent-engine/edge/llm/credentials", () => ({
  resolveOrgLlmConfig: vi.fn(async () => ({
    provider: "openai",
    origemDaChave: "credencial_da_organizacao",
    defaultModel: "gpt-5",
    params: {},
    enabledModels: [],
    orcamento: { modo: "off", tetoCents: 0, efetivoEm: null, limiarPct: 80 },
    orcamentoIndisponivelPorque: null,
    baseUrl: null,
    apiKey: "chave-de-teste",
  })),
}));
vi.mock("@/lib/agent-engine/db/request-pool", () => ({
  getRequestPool: () => ({ query: async () => ({ rows: [] }) }),
}));
vi.mock("@/lib/agent-engine/agent/human-handoff", async (orig) => ({
  ...(await orig()),
  isLeadInHandoff: vi.fn(async () => false),
}));
vi.mock("@/lib/ai/agents/quem-atende-a-sessao", async (orig) => ({
  ...(await orig()),
  haQuemAtendaASessao: vi.fn(async () => true),
  palavrasDeQuemPodeAtender: vi.fn(async () => []),
}));
vi.mock("@/lib/ai/elegibilidade/consulta-supabase", () => ({
  decidirElegibilidadeDaConversaViaSupabase: vi.fn(async () => ({
    permite: true,
    motivo: "autorizado",
    bloqueioPorAllowlist: false,
  })),
}));
vi.mock("@/lib/ai/decisao/ponto", async (orig) => ({
  ...(await orig()),
  decidirNoPonto: decideInPointMock,
}));

import { logger } from "@/lib/logger";
import { MENSAGEM_REDIGIDA } from "@/lib/lgpd/cascata";

import { deriveMessageMedia } from "@/workers/media-derive-worker";

type Row = Record<string, unknown>;

const ORG = "11111111-1111-4111-8111-111111111111";
const CONV = "33333333-3333-4333-8333-333333333333";
const CONT = "66666666-6666-4666-8666-666666666666";
const SESS = "77777777-7777-4777-8777-777777777777";

let message: Row = {};
let conversation: Row = {};
let organization: Row = {};
let contact: Row = {};
let inserts: Array<{ tabela: string; linha: Row }> = [];
let updates: Array<{ tabela: string; patch: Row }> = [];

const ofValue = (table: string): Row[] => inserts.filter((i) => i.tabela === table).map((i) => i.linha);
const changesOf = (table: string): Row[] => updates.filter((u) => u.tabela === table).map((u) => u.patch);
const notices = (): Row[] => ofValue("agent_inbox_items");

function baseOfTable(table: string): Row[] {
  if (table === "messages") return [message];
  if (table === "conversations") return [conversation];
  if (table === "organizations") return [organization];
  if (table === "contacts") return [contact];
  return [];
}


function createAdmin(): unknown {
  const from = (table: string) => {
    const eqs: Array<[string, unknown]> = [];
    const operators: Array<[string, string, unknown]> = [];
    let limit: number | null = null;

    const rows = (): Row[] => {
      let ls = baseOfTable(table);
      for (const [column, value] of eqs) ls = ls.filter((l) => l[column] === value);
      for (const [column, operator, value] of operators) {
        ls = ls.filter((l) => (operator === "isdistinct" ? l[column] !== value : l[column] === value));
      }
      return limit === null ? ls : ls.slice(0, limit);
    };

    const terminais: Record<string, unknown> = {
      select: () => chain,
      eq: (column: string, value: unknown) => {
        eqs.push([column, value]);
        return chain;
      },
      is: (column: string, value: unknown) => {
        eqs.push([column, value]);
        return chain;
      },
      filter: (column: string, operator: string, value: unknown) => {
        operators.push([column, operator, value]);
        return chain;
      },
      limit: (n: number) => {
        limit = n;
        return chain;
      },
      insert: (row: Row | Row[]) => {
        for (const l of Array.isArray(row) ? row : [row]) inserts.push({ tabela: table, linha: l });
        return Promise.resolve({ error: null });
      },
      update: (patch: Row) => {
        updates.push({ tabela: table, patch });
        return chain;
      },
      maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
      single: async () => ({ data: rows()[0] ?? null, error: null }),
      then: (ok: (v: unknown) => unknown, failure?: (e: unknown) => unknown) =>
        Promise.resolve({ data: rows(), error: null }).then(ok, failure),
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const chain: any = new Proxy(terminais, {
      get: (target, prop) => (prop in target ? target[prop as keyof typeof target] : () => chain),
    });
    return chain;
  };

  return {
    from,
    storage: {
      from: () => ({
        download: async () => ({ data: new Blob([new Uint8Array([1, 2, 3])]), error: null }),
      }),
    },
    rpc: async () => ({ data: null, error: null }),
  };
}

function eventRow() {
  return {
    id: "ev1",
    organization_id: ORG,
    event_type: "media.derive_requested",
    entity_kind: "message",
    entity_id: "msg1",
    payload: { message_id: "msg1" },
    metadata: {},
    consumed_by: [],
    attempts: 0,
  };
}

function jevWarning(tasks: Record<string, unknown>): Record<string, unknown> {
  return {
    jev: {
      ligado: true,
      aceite: { em: "2026-09-26T12:00:00.000Z", por: "88888888-8888-4888-8888-888888888888", alcance: "mensagem" },
      tarefas: { humano: { estado: "desligada" }, ...tasks },
    },
  };
}


function jevResponde(noul: number): void {
  decideInPointMock.mockImplementation(async (entry: unknown, deps?: unknown) => ({
    ok: true,
    respostas: { humano: { tipo: "noul", noul }, opt_out: { tipo: "noul", noul } },
    modelo: "jev-de-teste",
    latenciaMs: 4,
    uso: { tokensDeEntrada: 200, tokensDeSaida: 3 },
  }));
}

function leakedTranscription(transcription: string): boolean {
  const everything = JSON.stringify({
    inserts,
    updates: updates.filter((u) => u.tabela !== "messages"),
    logs: {
      info: (logger.info as ReturnType<typeof vi.fn>).mock.calls,
      warn: (logger.warn as ReturnType<typeof vi.fn>).mock.calls,
      error: (logger.error as ReturnType<typeof vi.fn>).mock.calls,
    },
  });
  return everything.includes(transcription);
}

beforeEach(() => {
  vi.clearAllMocks();
  H.transcricao = "";
  inserts = [];
  updates = [];
  message = {
    id: "msg1",
    organization_id: ORG,
    conversation_id: CONV,
    body: null,
    direction: "inbound",
    sent_via: "crm",
    type: "audio",
    media_mime: "audio/ogg",
    media_storage_path: `${ORG}/${CONV}/msg1.ogg`,
    media_derived_status: null,
    metadata: null,
    created_at: "2026-10-03T21:00:00.000Z",
  };
  conversation = {
    id: CONV,
    organization_id: ORG,
    contact_id: CONT,
    channel_session_id: SESS,
    is_group: false,
    active_ai_agent_id: null,
    status: "pending",
    assigned_to_user_id: null,
    bot_silenced_until: null,
    last_handoff_at: null,
  };
  organization = { id: ORG, locale: "pt-BR", settings: {} };
  contact = { id: CONT, organization_id: ORG, is_blocked: false };
});

describe("the order dictated in audio (#2233)", () => {
  it("the rule recognizes the request in the transcript: it opens the warning, with the task OFF, and does not block", async () => {
    H.transcricao = "não quero mais receber mensagem nenhuma de vocês";

    const r = await deriveMessageMedia(eventRow());

    expect(r.status).toBe("ok");
    expect(
      decideInPointMock,
      "a tarefa do Jev está desligada: quem decide aqui é a regra de hoje",
    ).not.toHaveBeenCalled();
    expect(notices(), "um aviso por conversa e pedido, com o kind do #1747").toHaveLength(1);
    expect(notices()[0]).toMatchObject({
      kind: "jev_parar_de_receber",
      severity: "warn",
      ref_kind: "conversation",
      ref_id: CONV,
      organization_id: ORG,
    });
    expect(String(notices()[0]!.title)).toContain("A client asked to stop receiving messages in a voice message");
    expect(changesOf("contacts"), "sobre o transcrito nada é bloqueado").toEqual([]);
    expect(ofValue("contacts"), "sobre o transcrito nada é bloqueado").toEqual([]);
    expect(ofValue("llm_calls"), "sem chamada não há custo nenhum").toEqual([]);
    expect(ofValue("jev_observacoes")).toEqual([]);
    expect(leakedTranscription(H.transcricao), "a transcrição não vaza em log nem na Central").toBe(false);
  });

  it("the rule does not recognize: Jev is asked (only where she said no) and his warning opens", async () => {
    H.transcricao = "pode tirar meu número daí, por favor";
    organization.settings = jevWarning({ opt_out: { estado: "decidindo" } });
    jevResponde(0.95);

    const r = await deriveMessageMedia(eventRow());

    expect(r.status).toBe("ok");
    expect(decideInPointMock).toHaveBeenCalledTimes(1);
    const questions = (decideInPointMock.mock.calls[0]![0] as { perguntas: Record<string, unknown> }).perguntas;
    expect(Object.keys(questions), "a cascata: o humano está desligado, o opt_out pergunta").toEqual(["opt_out"]);
    expect(ofValue("jev_observacoes")).toHaveLength(1);
    expect(ofValue("jev_observacoes")[0]).toMatchObject({ tarefa: "opt_out", rotulo_jev: "sim", rotulo_atual: "nao" });
    expect(ofValue("llm_calls")).toHaveLength(1);
    expect(notices()).toHaveLength(1);
    expect(notices()[0]).toMatchObject({ kind: "jev_parar_de_receber" });
    expect(changesOf("contacts"), "nem o Jev bloqueia ninguém").toEqual([]);
    expect(leakedTranscription(H.transcricao)).toBe(false);
  });

  it("control: 'is there a way to stop the pain?' transcript → nothing (the classic case of detection.ts)", async () => {
    H.transcricao = "tem como parar a dor depois da extração?";
    organization.settings = jevWarning({ opt_out: { estado: "decidindo" } });
    jevResponde(0.02);

    const r = await deriveMessageMedia(eventRow());

    expect(r.status).toBe("ok");
    expect(decideInPointMock, "a regra disse não, então o Jev foi perguntado").toHaveBeenCalledTimes(1);
    expect(ofValue("jev_observacoes")[0]).toMatchObject({ rotulo_jev: "nao" });
    expect(notices(), "abaixo do corte de 0,8 não há aviso nem bloqueio").toEqual([]);
    expect(changesOf("contacts")).toEqual([]);
  });

  it("ATTENDANT audio is not requested", async () => {
    H.transcricao = "não quero mais receber mensagem nenhuma de vocês";
    message.sent_via = "external_device";
    organization.settings = jevWarning({ opt_out: { estado: "decidindo" } });
    jevResponde(0.95);

    const r = await deriveMessageMedia(eventRow());

    expect(r.status).toBe("ok");
    expect(decideInPointMock, "a fala nossa não é pedido do cliente").not.toHaveBeenCalled();
    expect(notices()).toEqual([]);
    expect(changesOf("contacts")).toEqual([]);
  });

  it("missing credential → zero lines in llm_calls and no warning", async () => {
    H.transcricao = "pode tirar meu número daí, por favor";
    organization.settings = jevWarning({ opt_out: { estado: "decidindo" } });
    decideInPointMock.mockResolvedValue({
      ok: false,
      motivo: "sem_credencial",
      exigeAcao: false,
      defeitoNosso: false,
      status: null,
      latenciaMs: 1,
    });

    const r = await deriveMessageMedia(eventRow());

    expect(r.status).toBe("ok");
    expect(decideInPointMock).toHaveBeenCalledTimes(1);
    expect(ofValue("llm_calls"), "sem credencial não há chamada que cobrar").toEqual([]);
    expect(ofValue("jev_observacoes")).toEqual([]);
    expect(notices()).toEqual([]);
    expect(changesOf("contacts")).toEqual([]);
  });

  it("message already anonymized: the transcription is not even recorded and nothing opens (the lesson from #2191)", async () => {
    H.transcricao = "não quero mais receber mensagem nenhuma de vocês";
    message.body = MENSAGEM_REDIGIDA;
    organization.settings = jevWarning({ opt_out: { estado: "decidindo" } });
    jevResponde(0.95);

    const r = await deriveMessageMedia(eventRow());

    expect(r.status).toBe("skipped");
    expect(decideInPointMock).not.toHaveBeenCalled();
    expect(notices()).toEqual([]);
    expect(changesOf("contacts")).toEqual([]);
  });
});
