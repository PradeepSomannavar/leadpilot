// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const deps = vi.hoisted(() => ({
  banco: { atual: null as unknown },
  embedText: vi.fn(),
  resolverChave: vi.fn(),
  criarVersao: vi.fn(),
  marcarPronta: vi.fn(),
  ativar: vi.fn(),
  marcarFalha: vi.fn(),
  perfil: vi.fn(),
}));

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => deps.banco.atual }));
vi.mock("@/lib/ai/embed", () => ({ embedText: deps.embedText }));
vi.mock("@/lib/ai/embeddings/chave", () => ({
  resolverChaveDeEmbedding: deps.resolverChave,
  modeloDeEmbedding: () => "text-embedding-3-small",
}));
vi.mock("@/lib/ai/rag/version", () => ({
  createKnowledgeVersion: deps.criarVersao,
  markVersionReady: deps.marcarPronta,
  activateVersion: deps.ativar,
  markVersionFailed: deps.marcarFalha,
}));
vi.mock("@/lib/legal/perfil-do-pais", () => ({ perfilDaOrganizacao: deps.perfil }));
vi.mock("@/lib/ai/anonymize", () => ({
  anonymize: (text: string) => ({ anonymized: text, hits: [] }),
  detectResidualPii: () => null,
  padroesDaIngestao: () => ({}),
}));

import { ingestConversationsBatch } from "@/lib/ai/rag/ingest/conversations";

const ORG = "11111111-1111-4111-8111-111111111111";
const AGENT = "22222222-2222-4222-8222-222222222222";

type Row = Record<string, unknown>;

const hoursBehind = (h: number) => new Date(Date.now() - h * 60 * 60 * 1000).toISOString();

function createDatabaseFalse(conversations: Row[], messages: Row[]) {
  const state = {
    conversas: conversations.map((c) => ({ ...c })),
    chunks: [] as Row[],
  };

  const evaluateTerm = (row: Row, term: string): boolean => {
    const m = /^([a-z_]+)\.([a-z]+)\.(.+)$/.exec(term.trim());
    if (!m) throw new Error(`termo nao suportado no banco falso: ${term}`);
    const [, col = "", op = "", value = ""] = m;
    const v = row[col];
    if (op === "gt") return v != null && String(v) > value;
    if (op === "lt") return v != null && String(v) < value;
    throw new Error(`op nao suportada no banco falso: ${op}`);
  };

  type Pred = (l: Row) => boolean;

  class Chain {
    ops: Pred[] = [];
    payload: Row | null = null;
    limite: number | null = null;
    private tabela: string;

    constructor(table: string) {
      this.tabela = table;
    }

    eq(col: string, val: unknown) {
      this.ops.push((l) => l[col] === val);
      return this;
    }
    gt(col: string, val: string) {
      this.ops.push((l) => l[col] != null && String(l[col]) > val);
      return this;
    }
    is(col: string, val: unknown) {
      this.ops.push((l) => l[col] === val);
      return this;
    }
    in(col: string, vals: readonly unknown[]) {
      const set = new Set(vals);
      this.ops.push((l) => set.has(l[col]));
      return this;
    }
    or(expr: string) {
      const termos = expr.split(",");
      this.ops.push((l) => termos.some((t) => evaluateTerm(l, t)));
      return this;
    }
    order() {
      return this;
    }
    limit(n: number) {
      this.limite = n;
      return this;
    }
    select() {
      return this;
    }
    update(payload: Row) {
      this.payload = payload;
      return this;
    }
    private linhas(): Row[] {
      const base =
        this.tabela === "conversations"
          ? state.conversas
          : this.tabela === "messages"
            ? messages
            : this.tabela === "ai_knowledge_sources"
              ? [{ id: "fonte-1", organization_id: ORG, source_type: "conversas", is_active: true }]
              : [];
      const filtradas = base.filter((l) => this.ops.every((f) => f(l)));
      return this.limite == null ? filtradas : filtradas.slice(0, this.limite);
    }
    private executar(): { data: Row[]; error: null } {
      const matched = this.linhas();
      if (this.payload) for (const l of matched) Object.assign(l, this.payload);
      return { data: matched, error: null };
    }
    maybeSingle() {
      return { data: this.linhas()[0] ?? null, error: null };
    }
    single() {
      return { data: this.linhas()[0] ?? null, error: null };
    }
    then(resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) {
      return Promise.resolve(this.executar()).then(resolve, reject);
    }
  }

  const admin = {
    from(table: string) {
      if (table === "ai_chunks") {
        return {
          upsert: async (payload: Row) => {
            state.chunks.push(payload);
            return { error: null };
          },
        };
      }
      return new Chain(table);
    },
  };

  return { admin, estado: state };
}

const conversation = (id: string, extra: Row = {}): Row => ({
  id,
  organization_id: ORG,
  contact_id: `contato-${id}`,
  usable_for_rag: true,
  status: "resolved",
  rag_review_status: null,
  ...extra,
});

const messagesOf = (conversationId: string): Row[] => [
  { conversation_id: conversationId, organization_id: ORG, body: "Oi, tudo bem?", direction: "inbound", sent_at: hoursBehind(27) },
  { conversation_id: conversationId, organization_id: ORG, body: "Tudo e voce?", direction: "outbound", sent_at: hoursBehind(26) },
];

beforeEach(() => {
  vi.clearAllMocks();
  deps.embedText.mockImplementation(async () => ({ embedding: [0.1, 0.2] }));
  deps.resolverChave.mockImplementation(async () => ({ provedor: "openai" }));
  deps.criarVersao.mockImplementation(async () => ({ versionId: "versao-1" }));
  deps.marcarPronta.mockImplementation(async () => undefined);
  deps.ativar.mockImplementation(async () => undefined);
  deps.marcarFalha.mockImplementation(async () => undefined);
  deps.perfil.mockImplementation(async () => ({ codigo: "BR" }));
});

const runBatch = () =>
  ingestConversationsBatch({ organizationId: ORG, agentId: AGENT, sinceTs: new Date(Date.now() - 24 * 60 * 60 * 1000) });

describe("the batch window is the moment of eligibility (#3044)", () => {
  it("⭐ booked 25 hours ago and resolved NOW enter the lot", async () => {
    const { admin, estado: state } = createDatabaseFalse(
      [conversation("cA", { usable_for_rag_marked_at: hoursBehind(25), status_changed_at: hoursBehind(1) })],
      messagesOf("cA"),
    );
    deps.banco.atual = admin;

    const r = await runBatch();

    expect(r.processed).toBe(1);
    expect(state.conversas[0]!.rag_review_status).toBe("ingested");
    expect(state.chunks.map((c) => (c.metadata as Row).conversation_id)).toEqual(["cA"]);
  });

  it("⭐ marked NOW and resolved 25 hours ago continues to enter (the path that already worked)", async () => {
    const { admin, estado: state } = createDatabaseFalse(
      [conversation("cC", { usable_for_rag_marked_at: hoursBehind(0.1), status_changed_at: hoursBehind(25) })],
      messagesOf("cC"),
    );
    deps.banco.atual = admin;

    const r = await runBatch();

    expect(r.processed).toBe(1);
    expect(state.chunks.map((c) => (c.metadata as Row).conversation_id)).toEqual(["cC"]);
  });

  it("marked AND resolved more than 24 hours ago is left out; already `ingested` and `open` as well", async () => {
    const { admin, estado: state } = createDatabaseFalse(
      [
        conversation("cFora", { usable_for_rag_marked_at: hoursBehind(25), status_changed_at: hoursBehind(25) }),
        conversation("cIngerida", { usable_for_rag_marked_at: hoursBehind(2), status_changed_at: hoursBehind(2), rag_review_status: "ingested" }),
        conversation("cAberta", { usable_for_rag_marked_at: hoursBehind(2), status_changed_at: hoursBehind(2), status: "open" }),
        conversation("cD", { usable_for_rag_marked_at: hoursBehind(2), status_changed_at: hoursBehind(2) }),
      ],
      [...messagesOf("cFora"), ...messagesOf("cIngerida"), ...messagesOf("cAberta"), ...messagesOf("cD")],
    );
    deps.banco.atual = admin;

    const r = await runBatch();

    expect(r.processed).toBe(1);
    const ingeridas = state.chunks.map((c) => (c.metadata as Row).conversation_id);
    expect(ingeridas).toEqual(["cD"]);
    expect(state.conversas.find((c) => c.id === "cFora")!.rag_review_status).toBeNull();
    expect(state.conversas.find((c) => c.id === "cAberta")!.rag_review_status).toBeNull();
  });
});
