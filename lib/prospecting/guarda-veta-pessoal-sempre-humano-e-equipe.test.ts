import { beforeEach, describe, expect, it, vi } from "vitest";

const id = "10000000-0000-4000-8000-000000000001";
const CONVERSATION = id;

const CONTACT_CLEAN = {
  is_blocked: false,
  force_human: false,
  is_anonymized: false,
  source: "prospecting",
  consent: { legitimate_interest: { ref: "LIA-example" } },
  is_personal: false,
  ai_opt_out: false,
  tags: [] as string[],
};

const state = {
  contato: { ...CONTACT_CLEAN } as Record<string, unknown>,
  settings: {} as Record<string, unknown>,
  erroDaOrganizacao: false,
  conversation: {
    status: "open",
    last_inbound_at: null as string | null,
    last_outbound_at: null as string | null,
    assigned_to_user_id: null as string | null,
    bot_silenced_until: null as string | null,
  },
};

const sends: string[] = [];

const mocks = vi.hoisted(() => ({
  generate: vi.fn(),
  audit: vi.fn(),
  boundary: vi.fn(),
  preflight: vi.fn(),
  authorize: vi.fn(),
  knobs: vi.fn(),
  open: vi.fn(),
  paradas: vi.fn(),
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
      if (ctx.prospectingDelivery)
        await assertProspectingDelivery(customerOfSupa() as never, ctx.prospectingDelivery as never);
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
  prepararCandidatoNoEnvio: vi.fn(),
}));

import {
  assertProspectingContinuation,
  assertProspectingDelivery,
  contactMayBeProspected,
  motivoDoVetoDoContato,
} from "@/lib/prospecting/guard";
import { recordSend } from "@/lib/agent-engine/pacing/store";
import { ProspectingError } from "@/lib/prospecting/provider";
import { withProspectingLock } from "@/lib/prospecting/store";
import type { Campaign } from "@/lib/prospecting/store";
import { tickProspecting } from "@/lib/prospecting/worker";

function project(row: Record<string, unknown>, columns: string) {
  return Object.fromEntries(
    columns
      .split(",")
      .map((c) => c.trim())
      .filter((c) => c in row)
      .map((c) => [c, row[c]]),
  );
}

function customerOfSupa() {
  const rowsLocal: Record<string, () => Record<string, unknown>> = {
    prospecting_candidates: () => ({
      campaign_id: id,
      contact_id: id,
      status: "sending",
      conversation_id: CONVERSATION,
    }),
    prospecting_campaigns: () => ({ status: "running" }),
    contacts: () => state.contato,
    conversations: () => state.conversation,
    organizations: () => ({ settings: state.settings }),
  };
  return {
    from(table: string) {
      let columnsLocal = "";
      const queryLocal = {
        select: (c: string) => {
          columnsLocal = c;
          return queryLocal;
        },
        eq: () => queryLocal,
        maybeSingle: async () => {
          if (table === "organizations" && state.erroDaOrganizacao)
            return { data: null, error: { message: "falhou" } };
          const rowLocal = rowsLocal[table]?.();
          return { data: rowLocal ? project(rowLocal, columnsLocal) : null, error: null };
        },
      };
      return queryLocal;
    },
  };
}

const ctx = { organizationId: id, candidateId: "candidate", conversationId: CONVERSATION };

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

function database() {
  return {
    query: vi.fn(async (sql: string, _params?: unknown[]) => {
      if (sql.startsWith("select * from prospecting_campaigns where organization_id=$1 and status='running'"))
        return { rows: [campaign] };
      if (sql.startsWith("select daily_message_limit")) return { rows: [{ daily_message_limit: 50 }] };
      if (sql.includes("count(*) filter"))
        return { rows: [{ campaign: 0, total: 0, retry_at: null, last_attempt: null }] };
      if (sql.startsWith("select * from prospecting_candidates")) return { rows: [candidate] };
      if (sql.startsWith("select locale from organizations")) return { rows: [{ locale: "pt-BR" }] };
      if (/^select (a\.)?published_version_id/.test(sql))
        return { rows: [{ published_version_id: id, operation_revision: 1 }] };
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

const BRANDS: Array<{
  caso: string;
  contato: Record<string, unknown>;
  settings?: Record<string, unknown>;
  motivo: string;
}> = [
  { caso: "ficha pessoal", contato: { is_personal: true }, motivo: "Contact marked as personal." },
  {
    caso: "sempre atendimento humano",
    contato: { ai_opt_out: true },
    motivo: "Contact marked as always human support.",
  },
  {
    caso: "etiqueta de contato interno (a comparação normaliza os dois lados)",
    contato: { tags: [" Interno "] },
    settings: { crm: { internal_contact_tags: ["interno"] } },
    motivo: "Internal contact (marked by tag).",
  },
  {
    caso: "etiqueta de contato da equipe",
    contato: { tags: ["socio"] },
    settings: { crm: { team_contact_tags: ["Socio"] } },
    motivo: "Team contact (marked by tag).",
  },
];

beforeEach(() => {
  vi.clearAllMocks();
  state.contato = { ...CONTACT_CLEAN };
  state.settings = {};
  state.erroDaOrganizacao = false;
  state.conversation = {
    status: "open",
    last_inbound_at: null,
    last_outbound_at: null,
    assigned_to_user_id: null,
    bot_silenced_until: null,
  };
  sends.length = 0;
  mocks.knobs.mockResolvedValue({ knobs: {} });
  mocks.open.mockReturnValue(true);
  mocks.preflight.mockResolvedValue({ permite: true });
  mocks.boundary.mockResolvedValue(undefined);
  mocks.authorize.mockResolvedValue({ ok: true, autorizou: true });
  mocks.paradas.mockResolvedValue([]);
  mocks.generate.mockResolvedValue({ ok: true, texto: "Olá! Queria entender como vocês atendem hoje." });
});

describe("Cold-outreach guard vetoes all three markers within candidate scope", () => {
  it.each(BRANDS)("$caso: rejects the first message with a reason without pausing the campaign", async (m) => {
    state.contato = { ...CONTACT_CLEAN, ...m.contato };
    state.settings = m.settings ?? {};
    const errorLocal = await assertProspectingDelivery(customerOfSupa() as never, ctx).catch((e: unknown) => e);
    expect(errorLocal).toBeInstanceOf(ProspectingError);
    expect((errorLocal as ProspectingError).message).toBe(m.motivo);
    expect((errorLocal as ProspectingError).status).toBe(409);
    expect((errorLocal as ProspectingError).escopo).toBe("candidato");
  });

  it.each(BRANDS)("$caso: stops the next bubble only for this candidate", async (m) => {
    state.contato = { ...CONTACT_CLEAN, ...m.contato };
    state.settings = m.settings ?? {};
    const errorLocal2 = await assertProspectingContinuation(customerOfSupa() as never, ctx).catch(
      (e: unknown) => e,
    );
    expect(errorLocal2).toBeInstanceOf(ProspectingError);
    expect((errorLocal2 as ProspectingError).message).toBe(m.motivo);
    expect((errorLocal2 as ProspectingError).escopo).toBe("candidato");
  });

  it("Control: unmarked contacts pass both checks", async () => {
    await expect(assertProspectingDelivery(customerOfSupa() as never, ctx)).resolves.toBeUndefined();
    await expect(assertProspectingContinuation(customerOfSupa() as never, ctx)).resolves.toBeUndefined();
  });

  it("A blocked contact who replied stops the next bubble for the conversation reason", async () => {
    state.contato = { ...CONTACT_CLEAN, is_blocked: true };
    state.conversation.last_inbound_at = new Date().toISOString();
    const errorLocal3 = await assertProspectingContinuation(customerOfSupa() as never, ctx).catch(
      (e: unknown) => e,
    );
    expect(errorLocal3).toBeInstanceOf(ProspectingError);
    expect((errorLocal3 as ProspectingError).message).toBe(
      "The person replied or the conversation was taken over; the outreach stopped here.",
    );
    expect((errorLocal3 as ProspectingError).escopo).toBe("candidato");
  });

  it("Control: an unlisted tag does not veto", async () => {
    state.contato = { ...CONTACT_CLEAN, tags: ["cliente-vip"] };
    state.settings = { crm: { internal_contact_tags: ["interno"], team_contact_tags: ["socio"] } };
    await expect(assertProspectingDelivery(customerOfSupa() as never, ctx)).resolves.toBeUndefined();
  });

  it("An existing blocked-contact veto no longer pauses the campaign", async () => {
    state.contato = { ...CONTACT_CLEAN, is_blocked: true };
    const errorLocal4 = await assertProspectingDelivery(customerOfSupa() as never, ctx).catch((e: unknown) => e);
    expect((errorLocal4 as ProspectingError).message).toBe("Contact blocked.");
    expect((errorLocal4 as ProspectingError).escopo).toBe("candidato");
  });

  it("A no-longer-cold conversation retains campaign scope for the #2680 bubble control", async () => {
    state.conversation.last_outbound_at = new Date().toISOString();
    const errorLocal5 = await assertProspectingDelivery(customerOfSupa() as never, ctx).catch((e: unknown) => e);
    expect((errorLocal5 as ProspectingError).message).toBe(
      "Contact already served, taken over by a human or without authorization for this outreach.",
    );
    expect((errorLocal5 as ProspectingError).escopo).toBe("campanha");
  });

  it("Fails closed: unreadable organization lists block campaign-scoped outreach", async () => {
    state.erroDaOrganizacao = true;
    const errorLocal6 = await assertProspectingDelivery(customerOfSupa() as never, ctx).catch((e: unknown) => e);
    expect((errorLocal6 as ProspectingError).message).toBe("Campaign paused or data unavailable.");
    expect((errorLocal6 as ProspectingError).escopo).toBe("campanha");
  });


  it("Pure rules reject all three markers and accept clean contacts", () => {
    expect(contactMayBeProspected(CONTACT_CLEAN)).toBe(true);
    expect(contactMayBeProspected({ ...CONTACT_CLEAN, is_personal: true })).toBe(false);
    expect(contactMayBeProspected({ ...CONTACT_CLEAN, ai_opt_out: true })).toBe(false);
    expect(
      contactMayBeProspected({ ...CONTACT_CLEAN, tags: ["interno"] }, { internas: ["interno"], daEquipe: [] }),
    ).toBe(false);
  });
});

describe("Tick marks vetoed companies failed with a reason while the campaign remains running", () => {
  it.each(BRANDS)("$caso: sends and generates nothing without pausing the campaign", async (m) => {
    state.contato = { ...CONTACT_CLEAN, ...m.contato };
    state.settings = m.settings ?? {};
    const db = await runOTick();

    expect(sends, "a abordagem saiu para quem não podia recebê-la").toHaveLength(0);
    expect(mocks.generate).not.toHaveBeenCalled();
    const paused = db.query.mock.calls.find(([q]) =>
      String(q).includes("update prospecting_campaigns set status='paused'"),
    );
    expect(paused, "a campanha foi PAUSADA por causa de um contato").toBeUndefined();
    const failed = db.query.mock.calls.find(([q]) =>
      String(q).startsWith("update prospecting_candidates set status='failed',error=$3"),
    );
    expect(failed?.[1]?.[2]).toBe(m.motivo);
  });

  it.each(BRANDS)("$caso: a vetoed candidate consumes neither number capacity nor interval", async (m) => {
    state.contato = { ...CONTACT_CLEAN, ...m.contato };
    state.settings = m.settings ?? {};
    const db = await runOTick();
    const sqls = db.query.mock.calls.map(([q]) => String(q));
    expect(sqls.some((q) => q.includes("status='sending',attempted_at=now()")), "gravou attempted_at").toBe(false);
    expect(sqls.some((q) => q.startsWith("update prospecting_campaigns set next_send_at")), "agendou o intervalo").toBe(
      false,
    );
    expect(recordSend, "reservou a vaga do número").not.toHaveBeenCalled();
    const failedLocal = db.query.mock.calls.find(([q]) =>
      String(q).startsWith("update prospecting_candidates set status='failed',error=$3"),
    );
    expect(String(failedLocal?.[0])).toContain("status='queued'");
  });

  it("List-read failure before reservation makes the full guard fail closed and pause", async () => {
    state.erroDaOrganizacao = true;
    const db = await runOTick();
    expect(sends).toHaveLength(0);
    const pausedLocal = db.query.mock.calls.find(([q]) =>
      String(q).includes("update prospecting_campaigns set status='paused'"),
    );
    expect(pausedLocal?.[1]?.[2]).toBe("Campaign paused or data unavailable.");
  });

  it("Control: a clean contact receives outreach through the same path", async () => {
    const db = await runOTick();
    expect(recordSend).toHaveBeenCalledTimes(1);
    expect(sends).toHaveLength(1);
    expect(
      db.query.mock.calls.some(([q]) => String(q).includes("update prospecting_campaigns set status='paused'")),
    ).toBe(false);
  });
});
