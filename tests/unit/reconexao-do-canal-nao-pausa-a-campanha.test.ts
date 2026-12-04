import { beforeEach, describe, expect, it, vi } from "vitest";

const id = "10000000-0000-4000-8000-000000000001";
const STAGE = "10000000-0000-4000-8000-000000000002";
const CONVERSATION = id;
const AGENT = id;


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

const sqls: string[] = [];

let statusChannel: string | null = "WORKING";

let providerChannel: string = CHANNEL_PROVIDER_WAHA;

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
  router: vi.fn(),
  agentePublicado: vi.fn(),
}));

vi.mock("@/app/api/v1/messages/_handler", async () => {


  const { assertProspectingDelivery } = await vi.importActual<
    typeof import("@/lib/prospecting/guard")
  >("@/lib/prospecting/guard");
  return {
    sendMessageHandler: async (
      supabase: unknown,
      ctx: { prospectingDelivery?: unknown },
      input: { body: string },
    ) => {
      if (ctx.prospectingDelivery)
        await assertProspectingDelivery(customerSupa() as never, ctx.prospectingDelivery as never);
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
    age: number,
    steps: Array<{ minAgeDays: number; cap: number | null }>,
  ) => {
    let cap: number | null = steps[0]?.cap ?? null;
    for (const d of steps) if (age >= d.minAgeDays) cap = d.cap;
    return cap;
  },
}));
vi.mock("@/lib/env", () => ({ env: {} }));
vi.mock("@/lib/organizacao/operante", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/organizacao/operante")>()),
  idsDeOrgsParadas: mocks.paradas,
}));


vi.mock("@/lib/agent-engine/agent/router-config", () => ({ loadActiveRouter: mocks.router }));
vi.mock("@/lib/agent-engine/agent/agent-config", () => ({
  loadPublishedAgentConfig: mocks.agentePublicado,
}));


vi.mock("@/lib/prospecting/store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/prospecting/store")>()),
  withProspectingLock: vi.fn(),
  prepararCandidatoNoEnvio: mocks.prepare,
}));

import { CHANNEL_PROVIDER_META, CHANNEL_PROVIDER_WAHA } from "@/lib/channels/capabilities";
import { CanalReconectandoError, ProspectingError } from "@/lib/prospecting/provider";
import {
  MSG_CANAL_DESCONECTADO,
  MSG_CANAL_RECONECTANDO,
  validateConfig,
  withProspectingLock,
} from "@/lib/prospecting/store";
import type { Campaign } from "@/lib/prospecting/store";
import { TETO_DO_ADIAMENTO_MS, tickProspecting } from "@/lib/prospecting/worker";


function customerSupa() {
  const rows: Record<string, unknown> = {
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
      const query = {
        select: () => query,
        eq: () => query,
        maybeSingle: async () => ({
          data: table === "conversations" ? state.conversation : (rows[table] ?? null),
          error: null,
        }),
      };
      return query;
    },
  };
}

const campaign = {
  id,
  organization_id: id,
  next_send_at: new Date(0),
  channel_down_since: null as Date | null,
  config: {
    agent_id: AGENT,
    channel_session_id: id,
    pipeline_id: id,
    stage_id: id,
    qualified_stage_id: STAGE,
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

const textTemplate =
  "Olá! Somos a Acme e ajudamos lojas como a de vocês a vender mais.\n\n" +
  "Queria entender como vocês atendem hoje.";


function database() {
  return {
    query: vi.fn(async (sql: string, params?: unknown[]) => {
      sqls.push(sql);
      if (
        sql.startsWith(
          "select * from prospecting_campaigns where organization_id=$1 and status='running'",
        )
      )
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

      if (sql.startsWith("select v.tool_ids,v.pipeline_ids from ai_agents a"))
        return { rows: [{ tool_ids: ["crm_move_lead_stage"], pipeline_ids: [id] }] };
      if (sql.startsWith("select provider,status from channel_sessions"))
        return {
          rows: statusChannel === null ? [] : [{ provider: providerChannel, status: statusChannel }],
        };
      if (sql.includes("from crm_stages")) return { rows: [{ id }, { id: STAGE }] };
      return { rows: [] };
    }),
  };
}


async function runTick() {
  const db = database();
  (withProspectingLock as unknown as ReturnType<typeof vi.fn>).mockImplementation(
    async (poolLocal: unknown, org: unknown, fn: (d: unknown) => Promise<unknown>) => fn(db),
  );
  const pool = { query: vi.fn(async () => ({ rows: [{ organization_id: id }] })) };
  await tickProspecting(pool as never, customerSupa() as never);
  return db;
}

type Database = ReturnType<typeof database>;

function paramsOf(db: Database, excerpt: string): unknown[] | null {
  const call = db.query.mock.calls.find(([q]) => String(q).includes(excerpt));
  return call?.[1] ?? null;
}

function applyWritesInCampaign(db: Database) {
  for (const [q] of db.query.mock.calls) {
    const sql = String(q);
    if (!sql.startsWith("update prospecting_campaigns set") || !sql.includes("channel_down_since="))
      continue;
    if (sql.includes("channel_down_since=coalesce(channel_down_since,now())"))
      campaign.channel_down_since ??= new Date();
    else if (sql.includes("channel_down_since=now()")) campaign.channel_down_since = new Date();
    else if (sql.includes("channel_down_since=null")) campaign.channel_down_since = null;
    else throw new Error(`escrita de channel_down_since que o dublê não conhece: ${sql}`);
  }
}


function reasonOfPause(db: Database): unknown {
  return paramsOf(db, "update prospecting_campaigns set status='paused'")?.[2] ?? null;
}

beforeEach(() => {
  vi.clearAllMocks();
  statusChannel = "WORKING";
  providerChannel = CHANNEL_PROVIDER_WAHA;
  state.conversation = {
    status: "open",
    last_inbound_at: null,
    last_outbound_at: null,
    assigned_to_user_id: null,
    bot_silenced_until: null,
  };
  sends.length = 0;
  sqls.length = 0;


  campaign.channel_down_since = null;
  campaign.next_send_at = new Date(0);
  mocks.knobs.mockResolvedValue({ knobs: {} });
  mocks.open.mockReturnValue(true);
  mocks.preflight.mockResolvedValue({ permite: true });
  mocks.boundary.mockResolvedValue(undefined);
  mocks.authorize.mockResolvedValue({ ok: true });
  mocks.paradas.mockResolvedValue([]);
  mocks.router.mockResolvedValue(null);
  mocks.agentePublicado.mockResolvedValue({ agentId: AGENT });
  mocks.generate.mockResolvedValue({ ok: true, texto: textTemplate });
});

describe("seconds reconnection does not pause the campaign (issue #3073)", () => {
  it("channel reconnecting (`STARTING`): the campaign is NOT paused and sending is POSTPONED", async () => {
    statusChannel = "STARTING";
    const db = await runTick();



    expect(
      reasonOfPause(db),
      "a campanha foi PAUSADA porque a conexão reconectou por instantes",
    ).toBeNull();



    const postponed = paramsOf(db, "channel_down_since=coalesce(channel_down_since,now())");
    expect(postponed, "o envio não foi adiado — a rodada tentaria de novo a cada tick").not.toBeNull();
    const resumeIn = postponed?.[2];
    expect(resumeIn, "o adiamento não gravou um instante de retomada").toBeInstanceOf(Date);
    expect((resumeIn as Date).getTime()).toBeGreaterThan(Date.now());

    const postponement = db.query.mock.calls.find(([q]) =>
      String(q).includes("channel_down_since=coalesce(channel_down_since,now())"),
    )?.[0];
    expect(String(postponement), "o adiamento reinicia o relógio do TETO a cada tick").toContain(
      "channel_down_since=coalesce(channel_down_since,now())",
    );



    expect(sends, "nenhuma bolha deveria sair com a conexão fora do ar").toHaveLength(0);
    expect(
      paramsOf(db, "campaign_id=$2 and status='sending'"),
      "a rodada marcou o candidato desta campanha como falho por causa do canal",
    ).toBeNull();
    expect(mocks.audit, "a rodada auditou um envio que não houve").not.toHaveBeenCalled();
  });

  it("control: ARCHIVED channel (missing line) continues to pause with its own reason", async () => {
    statusChannel = null;
    const db = await runTick();

    expect(reasonOfPause(db), "o canal arquivado deixou de pausar a campanha").toBe(
      "The chosen connection doesn't exist in this organization or was archived. Choose an active connection for this campaign.",
    );
    expect(sends).toHaveLength(0);
  });

  it("control: channel that requires an approved model continues to pause for its own reason", async () => {
    statusChannel = "WORKING";
    providerChannel = CHANNEL_PROVIDER_META;
    const db = await runTick();

    expect(reasonOfPause(db), "o canal sem a capability deixou de pausar a campanha").toBe(
      "This connection requires an approved template and isn't part of this campaign yet. Choose a connection that allows starting text conversations.",
    );
    expect(sends).toHaveLength(0);
  });

  it("control: disconnected channel that does NOT return alone (`FAILED`) pauses with connection reason", async () => {
    statusChannel = "FAILED";
    const db = await runTick();

    expect(reasonOfPause(db), "o canal caído de vez deixou de pausar a campanha").toBe(
      "The outgoing connection is disconnected and needs to be reconnected before the campaign continues.",
    );
    expect(sends).toHaveLength(0);
  });

  it("control: channel on `WORKING` sends normally (happy path did not regress)", async () => {
    const db = await runTick();

    expect(reasonOfPause(db), "a campanha foi pausada com o canal em WORKING").toBeNull();
    expect(paramsOf(db, "channel_down_since=coalesce(channel_down_since,now())"), "o envio foi adiado sem motivo").toBeNull();
    expect(sends.length, "nenhuma bolha saiu com o canal em WORKING").toBeGreaterThan(0);
    expect(mocks.audit.mock.calls[0]?.[0]).toMatchObject({ action: "prospecting.approach_sent" });
  });

  it("below the ceiling: the wait continues and DOES NOT pause (the ceiling does not regress to the defect)", async () => {
    statusChannel = "STARTING";

    campaign.channel_down_since = new Date(Date.now() - 5 * 60_000);
    const db = await runTick();

    expect(reasonOfPause(db), "pausou ANTES do teto — é o defeito de novo").toBeNull();
    expect(paramsOf(db, "channel_down_since=coalesce(channel_down_since,now())"), "não adiou com o canal fora do ar").not.toBeNull();
  });

  it("⭐ `STARTING` outside `WORKING` 2h ago: the PAUSE campaign (ceiling expired)", async () => {
    statusChannel = "STARTING";
    campaign.channel_down_since = new Date(Date.now() - 2 * 3_600_000);
    const db = await runTick();

    expect(
      reasonOfPause(db),
      "a espera passou do teto e a campanha continuou ativa sem enviar",
    ).toBe(MSG_CANAL_DESCONECTADO);


    expect(paramsOf(db, "channel_down_since=coalesce(channel_down_since,now())"), "pausou pelo teto mas ainda adiou").toBeNull();
    expect(sends).toHaveLength(0);
  });

  it("⭐ the cycle `STARTING`→`STOPPED`→`STARTING` over 2 hours: the wait ACCUMULATES and only pauses at the ceiling", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const start = new Date("2026-10-22T12:00:00Z").getTime();
      let pausedInMinute: number | null = null;
      let reason: unknown = null;
      for (let minute = 0; minute <= 120; minute += 10) {
        vi.setSystemTime(start + minute * 60_000);
        statusChannel = (minute / 10) % 2 === 0 ? "STARTING" : "STOPPED";
        const db = await runTick();
        applyWritesInCampaign(db);
        reason = reasonOfPause(db);
        if (reason !== null) {
          pausedInMinute = minute;
          break;
        }
      }

      expect(
        pausedInMinute,
        "a espera nunca chegou ao teto em 2h — o adiamento está reiniciando o relógio",
      ).not.toBeNull();
      expect(
        pausedInMinute,
        "a campanha pausou ANTES do teto (ou depois dele) com o canal só reconectando",
      ).toBe(TETO_DO_ADIAMENTO_MS / 60_000);
      expect(reason).toBe(MSG_CANAL_DESCONECTADO);

      expect(campaign.channel_down_since).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("the channel returns to `WORKING`: the wait is ZERA (otherwise it would get old and pause later)", async () => {
    statusChannel = "WORKING";
    campaign.channel_down_since = new Date(Date.now() - 5 * 60_000);
    const db = await runTick();

    expect(reasonOfPause(db), "pausou com o canal de volta no ar").toBeNull();
    expect(
      paramsOf(db, "set channel_down_since=null"),
      "o canal voltou a WORKING e a marca da espera não foi limpa",
    ).not.toBeNull();
  });
});

describe("the activation and resumption phrase is the same (issue #3073)", () => {
  it("`validateConfig` refuses reconnection with the phrase that applies on activation AND on resumption", async () => {
    statusChannel = "STARTING";
    providerChannel = CHANNEL_PROVIDER_WAHA;
    const error = await validateConfig(database() as never, id, campaign.config!).then(
      () => null,
      (e: unknown) => e,
    );

    expect(error).toBeInstanceOf(CanalReconectandoError);
    expect((error as ProspectingError).message).toBe(MSG_CANAL_RECONECTANDO);
    expect((error as ProspectingError).message).toContain("Try again in a moment.");

    expect((error as ProspectingError).message).not.toContain("o envio sai quando ela voltar");
  });

  it("the ceiling is 30 minutes and the short delay (1 min) remains short", async () => {
    expect(TETO_DO_ADIAMENTO_MS).toBe(30 * 60_000);
    expect(new CanalReconectandoError(MSG_CANAL_RECONECTANDO).retomarEmMs).toBe(60_000);
  });
});

describe("the channel check separates the three reasons (store.validateConfig)", () => {

  async function validate(status: string | null, provider: string = CHANNEL_PROVIDER_WAHA) {
    statusChannel = status;
    providerChannel = provider;
    return validateConfig(database() as never, id, campaign.config!).then(
      () => null,
      (e: unknown) => e,
    );
  }

  it("`STARTING` and `STOPPED` are TRANSIENT: their own error, not the configuration error", async () => {
    for (const status of ["STARTING", "STOPPED"]) {
      const error = await validate(status);
      expect(error, `${status} deixou de ser reconhecido como reconexão`).toBeInstanceOf(
        CanalReconectandoError,
      );
      expect((error as CanalReconectandoError).retomarEmMs).toBeGreaterThan(0);

      expect((error as ProspectingError).message).not.toContain("Choose an active connection");
    }
  });

  it("CLIMBS (`SCAN_QR_CODE`, `FAILED`) have not been postponed: they continue to pause", async () => {
    for (const status of ["SCAN_QR_CODE", "FAILED"]) {
      const error = await validate(status);
      expect(error, `${status} passou a adiar em vez de recusar`).not.toBeInstanceOf(
        CanalReconectandoError,
      );
      expect(error).toBeInstanceOf(ProspectingError);
      expect((error as ProspectingError).message).toBe(
        "The outgoing connection is disconnected and needs to be reconnected before the campaign continues.",
      );
    }
  });

  it("missing/archived channel and channel without capability have DIFFERENT messages from each other", async () => {
    const archived = await validate(null);
    const withoutCapability = await validate("WORKING", CHANNEL_PROVIDER_META);
    expect((archived as ProspectingError).message).toContain("The chosen connection doesn't exist in this organization or was archived.");
    expect((withoutCapability as ProspectingError).message).toContain("This connection requires an approved template and isn't part of this campaign yet.");
    expect((archived as ProspectingError).message).not.toBe(
      (withoutCapability as ProspectingError).message,
    );
  });

  it("channel in `WORKING` with capability passes validation", async () => {
    expect(await validate("WORKING")).toBeNull();
  });
});
