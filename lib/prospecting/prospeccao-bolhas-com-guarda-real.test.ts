import { beforeEach, describe, expect, it, vi } from "vitest";

const id = "10000000-0000-4000-8000-000000000001";
const CONVERSATION = id;

const state = {
  conversation: {
    status: "open",
    last_inbound_at: null as string | null,
    last_outbound_at: null as string | null,
    assigned_to_user_id: null as string | null,
    bot_silenced_until: null as string | null,
  },
};

const sends: string[] = [];
const guardsInEntry = { chamadas: 0 };
const sqls: string[] = [];

const mocks = vi.hoisted(() => ({
  generate: vi.fn(),
  audit: vi.fn(),
  boundary: vi.fn(),
  preflight: vi.fn(),
  authorize: vi.fn(),
  knobs: vi.fn(),
  open: vi.fn(),
  paradas: vi.fn(),
  prepare: vi.fn(),
}));

vi.mock("@/app/api/v1/messages/_handler", async () => {
  const { assertProspectingDelivery } = await vi.importActual<
    typeof import("@/lib/prospecting/guard")
  >("@/lib/prospecting/guard");
  return {
    sendMessageHandler: async (
      _supabase: unknown,
      ctx: { prospectingDelivery?: unknown },
      input: { body: string },
    ) => {
      if (ctx.prospectingDelivery) {
        guardsInEntry.chamadas++;
        await assertProspectingDelivery(customerOfSupa() as never, ctx.prospectingDelivery as never);
      }
      sends.push(input.body);
      state.conversation.last_outbound_at = new Date().toISOString();
      return { status: "sent", id: `balao-${sends.length}` };
    },
  };
});
vi.mock("@/lib/audit", () => ({ audit: mocks.audit }));
vi.mock("@/lib/agent-engine/agent/abordagem-de-formulario", () => ({
  gerarAbordagemDeFormulario: mocks.generate,
}));
vi.mock("@/lib/agent-engine/edge/llm/credentials", () => ({ llmEdgeConfigFromEnv: () => ({}) }));
vi.mock("@/lib/atendimento/origem", () => ({
  assertServiceBoundarySupabase: mocks.boundary,
  beginServiceAtOrigin: vi.fn(),
}));
vi.mock("@/lib/atendimento/fronteira", () => ({ parseServiceBoundary: (x: unknown) => x }));
vi.mock("@/lib/ai/elegibilidade/autorizacao", () => ({ autorizarContatoParaIA: mocks.authorize }));
vi.mock("@/lib/ai/elegibilidade/consulta-pre-go-live", () => ({
  decidirPreGoLiveDoCanalViaSupabase: mocks.preflight,
}));
vi.mock("@/lib/agent-engine/pacing/store", () => ({
  loadChannelKnobs: mocks.knobs,
  loadPacingState: vi.fn().mockResolvedValue({ sentToday: 0 }),
  recordSend: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/agent-engine/pacing/engine", () => ({
  janelaDeEnvioAberta: mocks.open,
  janelaDeProspeccaoAberta: () => true,
  proximaAberturaDaProspeccao: () => new Date(Date.now() + 3600000),
  decidePacing: () => ({ allow: true, waitMs: 0 }),
  proximaAberturaDaJanela: () => new Date(Date.now() + 3600000),
  warmupCapFor: (
    _age: number,
    steps: Array<{ minAgeDays: number; cap: number | null }>,
  ) => {
    let cap: number | null = steps[0]?.cap ?? null;
    for (const d of steps) if (_age >= d.minAgeDays) cap = d.cap;
    return cap;
  },
}));
vi.mock("@/lib/env", () => ({ env: {} }));
vi.mock("@/lib/organizacao/operante", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/organizacao/operante")>()),
  idsDeOrgsParadas: mocks.paradas,
}));
vi.mock("@/lib/prospecting/store", () => ({
  withProspectingLock: vi.fn(),
  synchronizeSearch: vi.fn(),
  validateConfig: vi.fn().mockResolvedValue(undefined),
  prepararCandidatoNoEnvio: mocks.prepare,
}));

import {
  assertProspectingContinuation,
  assertProspectingDelivery,
} from "@/lib/prospecting/guard";
import { ProspectingError } from "@/lib/prospecting/provider";
import { withProspectingLock } from "@/lib/prospecting/store";
import type { Campaign } from "@/lib/prospecting/store";
import { tickProspecting } from "@/lib/prospecting/worker";

function customerOfSupa() {
  const rowsLocal: Record<string, unknown> = {
    prospecting_candidates: {
      campaign_id: id,
      contact_id: id,
      status: "sending",
      conversation_id: CONVERSATION,
    },
    prospecting_campaigns: { status: "running" },
    contacts: {
      is_blocked: false,
      force_human: false,
      is_anonymized: false,
      source: "prospecting",
      consent: { legitimate_interest: { ref: "LIA-example" } },
    },
  };
  return {
    from(table: string) {
      const queryLocal = {
        select: () => queryLocal,
        eq: () => queryLocal,
        maybeSingle: async () => ({
          data: table === "conversations" ? state.conversation : (rowsLocal[table] ?? null),
          error: null,
        }),
      };
      return queryLocal;
    },
  };
}

const campaign = {
  id,
  organization_id: id,
  next_send_at: new Date(0),
  config: {
    agent_id: id,
    channel_session_id: id,
    pipeline_id: id,
    stage_id: id,
    qualified_stage_id: "10000000-0000-4000-8000-000000000002",
    instruction: "Oferta definida pelo operador",
    qualification: "Necessidade confirmada pela pessoa",
    daily_limit: 10,
    interval_minutes: 15,
    legal_basis_ref: "LIA-example",
  },
} as Campaign;

const candidate = {
  id: "candidate",
  contact_id: id,
  conversation_id: CONVERSATION,
  message_id: "stable-message",
  phone: "+551****0000",
  service_boundary: { conversation_id: CONVERSATION },
  data: { name: "Example", socials: [] },
};

const textOfTemplate =
  "Olá! Somos a Acme e ajudamos lojas como a de vocês a vender mais.\n\n" +
  "Queria entender como vocês atendem hoje.";

function database() {
  return {
    query: vi.fn(async (sql: string, _params?: unknown[]) => {
      sqls.push(sql);
      if (sql.startsWith("select * from prospecting_campaigns where organization_id=$1 and status='running'"))
        return { rows: [campaign] };
      if (sql.startsWith("select daily_message_limit")) return { rows: [{ daily_message_limit: 50 }] };
      if (sql.includes("count(*) filter"))
        return { rows: [{ campaign: 0, total: 0, retry_at: null, last_attempt: null }] };
      if (sql.startsWith("select * from prospecting_candidates")) return { rows: [candidate] };
      if (sql.startsWith("select locale from organizations")) return { rows: [{ locale: "pt-BR" }] };
      if (/^select (a\.)?published_version_id/.test(sql))
        return {
          rows: [
            {
              published_version_id: id,
              operation_revision: 1,
              split_messages: true,
              split_max_chars: 60,
            },
          ],
        };
      return { rows: [] };
    }),
  };
}

async function runOTick() {
  const db = database();
  (withProspectingLock as unknown as ReturnType<typeof vi.fn>).mockImplementation(
    async (_pool: unknown, _org: unknown, fn: (d: unknown) => Promise<unknown>) => fn(db),
  );
  const pool = { query: vi.fn(async () => ({ rows: [{ organization_id: id }] })) };
  await tickProspecting(pool as never, customerOfSupa() as never);
  return db;
}

beforeEach(() => {
  vi.clearAllMocks();
  state.conversation = {
    status: "open",
    last_inbound_at: null,
    last_outbound_at: null,
    assigned_to_user_id: null,
    bot_silenced_until: null,
  };
  sends.length = 0;
  sqls.length = 0;
  guardsInEntry.chamadas = 0;
  mocks.knobs.mockResolvedValue({ knobs: {} });
  mocks.open.mockReturnValue(true);
  mocks.preflight.mockResolvedValue({ permite: true });
  mocks.boundary.mockResolvedValue(undefined);
  mocks.authorize.mockResolvedValue({ ok: true });
  mocks.paradas.mockResolvedValue([]);
  mocks.generate.mockResolvedValue({ ok: true, texto: textOfTemplate });
});

describe("Bubbles after the first with the real guard (PR #2680 review)", () => {
  it("Second and third bubbles send despite the own-send timestamp WITHOUT pausing", async () => {
    const db = await runOTick();

    expect(sends[0], "a saída não está na 1ª bolha").toContain("reply PARAR");
    const paused = db.query.mock.calls.find(([q]) =>
      String(q).includes("update prospecting_campaigns set status='paused'"),
    );
    expect(paused?.[1]?.[2] ?? null, "a campanha foi PAUSADA no primeiro contato").toBeNull();
    expect(sends, "a abordagem parou na 1ª bolha").toHaveLength(3);
    expect(sends.at(-1)).not.toContain("reply PARAR");
    expect(guardsInEntry.chamadas).toBe(1);
    const candidatura = db.query.mock.calls.find(([q]) =>
      String(q).startsWith("update prospecting_candidates set status=$3"),
    );
    expect(candidatura?.[1]).toEqual([id, "candidate", "sent", null]);

    expect(mocks.audit.mock.calls[0]?.[0]).toMatchObject({
      action: "prospecting.approach_sent",
      metadata: { sent: true, bubbles_sent: 3, bubbles_total: 3 },
    });
  });

  it("Control: the REAL guard rejects existing last_outbound_at with campaign-scope 409", async () => {
    await expect(
      assertProspectingDelivery(customerOfSupa() as never, {
        organizationId: id,
        candidateId: "candidate",
        conversationId: CONVERSATION,
      }),
    ).resolves.toBeUndefined();

    state.conversation.last_outbound_at = new Date().toISOString();
    const errorLocal = await assertProspectingDelivery(customerOfSupa() as never, {
      organizationId: id,
      candidateId: "candidate",
      conversationId: CONVERSATION,
    }).catch((e: unknown) => e);
    expect(errorLocal).toBeInstanceOf(ProspectingError);
    expect((errorLocal as ProspectingError).message).toBe(
      "Contact already served, taken over by a human or without authorization for this outreach.",
    );
    expect((errorLocal as ProspectingError).status).toBe(409);
    expect((errorLocal as ProspectingError).escopo).toBe("campanha");
  });

  it("Control: the light check ignores our send timestamp but STOPS after a reply", async () => {
    const ctx = { organizationId: id, candidateId: "candidate", conversationId: CONVERSATION };
    state.conversation.last_outbound_at = new Date().toISOString();
    await expect(assertProspectingContinuation(customerOfSupa() as never, ctx)).resolves.toBeUndefined();

    state.conversation.last_inbound_at = new Date().toISOString();
    const errorLocal2 = await assertProspectingContinuation(customerOfSupa() as never, ctx).catch(
      (e: unknown) => e,
    );
    expect(errorLocal2).toBeInstanceOf(ProspectingError);
    expect((errorLocal2 as ProspectingError).status).toBe(409);
    expect((errorLocal2 as ProspectingError).escopo).toBe("candidato");
  });
});
