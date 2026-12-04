import { beforeEach, describe, expect, it, vi } from "vitest";

const sendMessageHandler = vi.fn(async (..._a: unknown[]) => ({ id: "msg-1",status:"sent" }));
const decide = vi.fn();
const completeTurnForEnrollment = vi.fn(async (..._a: unknown[]) => {});

vi.mock("@/app/api/v1/messages/_handler", () => ({ sendMessageHandler: (...a: unknown[]) => sendMessageHandler(...a) }));
vi.mock("@/lib/automation/start-conversation", () => ({
  ensureConversation: async () => "conv-1",
  sessaoProntaParaEnvio: async () => "sess-1",
}));
vi.mock("@/lib/ai/elegibilidade/consulta-supabase", () => ({
  decidirElegibilidadeDaConversaViaSupabase: (...a: unknown[]) => decide(...a),
}));
vi.mock("@/lib/followup/turn-bridge", () => ({
  completeTurnForEnrollment: (...a: unknown[]) => completeTurnForEnrollment(...a),
}));
vi.mock("@/lib/followup/engine", () => ({ createSupabaseAdminClient: () => ({}) }));
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import { enviarTextoFixoPendente } from "./enviar-texto-fixo";
import { StaleServiceBoundaryError } from "@/lib/atendimento/fronteira";
import { OrgNaoOperanteError } from "@/lib/organizacao/operante";
import { CHANNEL_CAPABILITIES, PROVIDERS_DE_MENSAGEM } from "@/lib/channels/capabilities";

const boundary = { organization_id: "org-1", contact_id: "contact-1", conversation_id: "conv-1", service_revision: 1, demanda_id: null, demanda_revision: null };
const JOB = {
  id: "job-1",
  organization_id: "org-1",
  contact_id: "contact-1",
  payload: { service_boundary: boundary, fixed_body: "Oi, tudo bem?", followup_enrollment_id: "enr-1", node_id: "node-1" },
};

const statusUpdates: string[] = [];

const ledgerInserts: Record<string, unknown>[] = [];
const filtersRunAfter: { op: string; col: string; v: string }[] = [];
const settleCalls: Record<string, unknown>[] = [];

const CONFIG = {

  sessao: "sess-1" as string | null,
  fuso: "America/Sao_Paulo" as string | null,
  knobs: {
    throttle_ms: null as number | null,
    jitter_max_ms: 0 as number | null,
    window_start_hour: 0 as number | null,
    window_end_hour: 24 as number | null,
    allow_sunday: true as boolean | null,
    timezone: null as string | null,
    warmup_daily_caps: null as unknown,

    number_activated_at: null as string | null,
  },

  followup: null as unknown,
  /** Estado do `pacing_ledger` deste número — o freio anti-ban do texto fixo. */
  ritmo: {
    ultimoEnvioIso: null as string | null,
    doDia: 0,
  },

  provider: null as string | null,

  ultimoInbound: null as string | null,

  camadaComercial: false as boolean | "falha",
  opcaoComDono: {
    ligada: false,
    contato: null as Record<string, unknown> | null,
    conversas: [] as Record<string, unknown>[],
  },
};

function restartConfig() {
  CONFIG.sessao = "sess-1";
  CONFIG.fuso = "America/Sao_Paulo";
  CONFIG.knobs = {
    throttle_ms: null,
    jitter_max_ms: 0,
    window_start_hour: 0,
    window_end_hour: 24,
    allow_sunday: true,
    timezone: null,
    warmup_daily_caps: null,
    number_activated_at: null,
  };
  CONFIG.followup = null;
  CONFIG.ritmo = { ultimoEnvioIso: null, doDia: 0 };
  CONFIG.provider = null;
  CONFIG.ultimoInbound = null;
  CONFIG.camadaComercial = false;
  CONFIG.opcaoComDono = { ligada: false, contato: null, conversas: [] };
  JOB.payload.fixed_body = "Oi, tudo bem?";
  delete (JOB.payload as Record<string, unknown>).fixed_media_url;
}


async function withClockIn<T>(instantISO: string, bodyLocal: () => Promise<T>): Promise<T> {
  vi.useFakeTimers({ now: new Date(instantISO), toFake: ["Date"] });
  try {
    return await bodyLocal();
  } finally {
    vi.useRealTimers();
  }
}

/** Admin stub: job_queue (select pending / claim / status) + followup_enrollments. */
function admin(revoked = false, failureOfRead: Error | null = null) {
  const make = (table: string) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const chain: any = {
      _table: table,
      _upd: null as Record<string, unknown> | null,
      select: () => chain,
      eq: () => chain,
      lte: (col: string, v: string) => (filtersRunAfter.push({ op: "lte", col, v }), chain),
      lt: (col: string, v: string) => (filtersRunAfter.push({ op: "lt", col, v }), chain),
      gte: () => chain,
      in: () => chain,
      single: () => Promise.resolve({data:table==="send_ledger"?{id:"ledger-1"}:{settings:{}},error:null}),
      insert: (p: Record<string, unknown>) => {
        if (table === "pacing_ledger") ledgerInserts.push(p);
        return chain;
      },
      order: () => chain,
      limit: () => chain,
      update: (p: Record<string, unknown>) => {
        chain._upd = p;
        if (table === "job_queue" && typeof p.status === "string") statusUpdates.push(p.status);
        return chain;
      },
      maybeSingle: () => {
        if (table === "job_queue" && chain._upd) return Promise.resolve({ data: { id: JOB.id, locked_by:chain._upd.locked_by, locked_at:chain._upd.locked_at }, error: null });
        if (table === "followup_enrollments")
          return Promise.resolve({ data: { current_node_id: "node-1",status:"active",revision:1,agent_id:"ag-1", pointer_id: "ptr-1" }, error: null });

        if (table === "followup_flow_pointers")
          return Promise.resolve({ data: { send_when_assigned: CONFIG.opcaoComDono.ligada }, error: null });
        if (table === "contacts") return Promise.resolve({ data: CONFIG.opcaoComDono.contato, error: null });
        if (table === "conversations") return Promise.resolve({ data: { channel_session_id: CONFIG.sessao, last_inbound_at: CONFIG.ultimoInbound }, error: null });
        if (table === "channel_sessions") return Promise.resolve({ data: CONFIG.provider ? { provider: CONFIG.provider } : null, error: null });
        if (table === "channel_knobs") return Promise.resolve({ data: CONFIG.knobs, error: null });
        if (table === "pacing_ledger")
          return Promise.resolve({
            data: CONFIG.ritmo.ultimoEnvioIso ? { sent_at: CONFIG.ritmo.ultimoEnvioIso } : null,
            error: null,
          });
        if (table === "org_guardrail_layers")
          return Promise.resolve(CONFIG.camadaComercial === "falha"
            ? { data: null, error: { message: "offline" } }
            : { data: { enabled: CONFIG.camadaComercial }, error: null });
        if (table === "organizations") return Promise.resolve({ data: { timezone: CONFIG.fuso }, error: null });
        if (table === "ai_agents") return Promise.resolve({ data: { published_version_id: "v1" }, error: null });
        if (table === "ai_agent_versions") return Promise.resolve({ data: { followup: CONFIG.followup }, error: null });
        return Promise.resolve({ data: null, error: null });
      },
      then: (r: (v: unknown) => unknown) => {
        if (table === "job_queue" && !chain._upd) {
          return Promise.resolve({ data: [JOB], error: null }).then(r);
        }

        if (table === "conversations") {
          return Promise.resolve({ data: CONFIG.opcaoComDono.conversas, error: null }).then(r);
        }

        if (table === "pacing_ledger") {
          return Promise.resolve({ data: null, count: CONFIG.ritmo.doDia, error: null }).then(r);
        }
        return Promise.resolve({ data: null, error: null }).then(r);
      },
    };
    return chain;
  };
  return { from: (t: string) => make(t), rpc: async (name:string,args:Record<string,unknown>) => {
    if(name==="fn_autonomous_turn_revoked") { return {data:revoked,error:failureOfRead}; }
    if(name==="fn_followup_inline_settle") {statusUpdates.push(args.p_done?"done":"pending");settleCalls.push(args);return {data:true,error:null};}
    if(name==="fn_followup_turno_descartado") {statusUpdates.push(`descartado:${args.p_org}:${args.p_job}`);return {data:true,error:null};}
    if(name==="fn_appointment_enrollment_current" || name==="fn_followup_job_current") return {data:true,error:null};
    return {data:{...boundary,status:"open",demanda_fechada_em:null},error:null};
  }} as never;
}

beforeEach(() => {
  vi.clearAllMocks();
  statusUpdates.length = 0;
  filtersRunAfter.length = 0;
  settleCalls.length = 0;
  ledgerInserts.length = 0;
  restartConfig();
});

describe("enviarTextoFixoPendente — eligibility gate", () => {
  it("ineligible conversations do NOT send; job becomes done", async () => {
    decide.mockResolvedValue({ permite: false, motivo: "sem_autorizacao", bloqueioPorAllowlist: true });
    const sent = await enviarTextoFixoPendente(admin());
    expect(sent).toBe(0);
    expect(sendMessageHandler).not.toHaveBeenCalled();
    expect(statusUpdates).toContain("done");
  });

  it("eligible conversations send normally", async () => {
    decide.mockResolvedValue({ permite: true, motivo: "autorizado", bloqueioPorAllowlist: false });
    const sentLocal = await enviarTextoFixoPendente(admin());
    expect(sentLocal).toBe(1);
    expect(sendMessageHandler).toHaveBeenCalledOnce();
  });

  it("eligibility read failures prevent sending and return job to pending", async () => {
    decide.mockRejectedValue(new Error("db down"));
    const sentLocal2 = await enviarTextoFixoPendente(admin());
    expect(sentLocal2).toBe(0);
    expect(sendMessageHandler).not.toHaveBeenCalled();
    expect(statusUpdates).toContain("pending");
  });
});

it.each(["queued","failed"])("%s neither counts sends nor advances flow",async status=>{
 decide.mockResolvedValue({permite:true});sendMessageHandler.mockResolvedValueOnce({id:"msg-1",status});
 expect(await enviarTextoFixoPendente(admin())).toBe(0);
 expect(completeTurnForEnrollment).not.toHaveBeenCalled();expect(statusUpdates).toContain("pending");
});

it("organization suspended after gate: settles done without resend or advancement", async () => {
  decide.mockResolvedValue({ permite: true, motivo: "gate_aberto", bloqueioPorAllowlist: false });
  sendMessageHandler.mockRejectedValueOnce(new OrgNaoOperanteError("org-1"));
  expect(await enviarTextoFixoPendente(admin())).toBe(0);
  expect(completeTurnForEnrollment).not.toHaveBeenCalled();
  expect(statusUpdates).toContain("done");
  expect(statusUpdates).not.toContain("pending");


  expect(statusUpdates).toEqual(["running", "descartado:org-1:job-1", "done"]);
});

it("nonsuspension failures never record turn_discarded", async () => {
  decide.mockResolvedValue({ permite: true });
  sendMessageHandler.mockRejectedValueOnce(new Error("canal fora"));
  await enviarTextoFixoPendente(admin());
  expect(statusUpdates.some((s) => s.startsWith("descartado"))).toBe(false);
});

it("expiry filtering covers the entire current millisecond with microsecond run_after", async () => {
  vi.useFakeTimers({ now: new Date("2026-09-26T10:04:46.558Z"), toFake: ["Date"] });
  try {
    decide.mockResolvedValue({ permite: true });
    await enviarTextoFixoPendente(admin());
  } finally {
    vi.useRealTimers();
  }
  const run = filtersRunAfter.filter((f) => f.col === "run_after");
  expect(run.length).toBeGreaterThanOrEqual(2);
  for (const f of run) expect(f).toEqual({ op: "lt", col: "run_after", v: "2026-09-26T10:04:46.559Z" });
});


it.each([true, false])("stale boundaries query canonical revocation: %s", async revokedLocal => {
  decide.mockResolvedValue({ permite: true });
  sendMessageHandler.mockRejectedValueOnce(new StaleServiceBoundaryError());
  const db = admin(revokedLocal);
  const rpc = vi.spyOn(db as {rpc: (name: string, args: Record<string, unknown>) => Promise<unknown>}, "rpc");
  expect(await enviarTextoFixoPendente(db)).toBe(0);
  expect(rpc).toHaveBeenCalledWith("fn_autonomous_turn_revoked", { p_org: "org-1", p_job: "job-1" });
  expect(statusUpdates.some(s => s.startsWith("descartado"))).toBe(revokedLocal);
  expect(statusUpdates.at(-1)).toBe("done");
  expect(completeTurnForEnrollment).not.toHaveBeenCalled();
});
it("revocation-query failures invent neither facts nor settlement", async () => {
  decide.mockResolvedValue({ permite: true });
  sendMessageHandler.mockRejectedValueOnce(new StaleServiceBoundaryError());
  await expect(enviarTextoFixoPendente(admin(false, new Error("rpc indisponível")))).rejects.toThrow("rpc indisponível");
  expect(statusUpdates).toEqual(["running"]);
});

describe("enviarTextoFixoPendente — dispatch window (#2658)", () => {
  const MONDAY_TO_FRIDAY_WINDOW = { send_window: { start: "08:00", end: "18:00", weekdays: [1, 2, 3, 4, 5] } };


  function configureWindowReal() {
    CONFIG.knobs = {
      throttle_ms: null,
      jitter_max_ms: 0,
      window_start_hour: 8,
      window_end_hour: 18,
      allow_sunday: true,
      timezone: null,
      warmup_daily_caps: null,


      number_activated_at: '2026-01-01T00:00:00Z',
    };
    CONFIG.followup = MONDAY_TO_FRIDAY_WINDOW;
  }

  it("03h with 8h–18h channel defers without sending and records reason", async () => {
    configureWindowReal();
    decide.mockResolvedValue({ permite: true, motivo: "autorizado" });


    const sentLocal3 = await withClockIn("2026-10-08T04:00:00Z", () => enviarTextoFixoPendente(admin()));

    expect(sentLocal3).toBe(0);
    expect(sendMessageHandler).not.toHaveBeenCalled();


    expect(completeTurnForEnrollment).toHaveBeenCalledOnce();
    expect(completeTurnForEnrollment.mock.calls[0]![4]).toEqual({
      kind: "deferred",
      until: new Date("2026-10-08T11:00:00Z"),
      reason: "outside_window",
    });


    const settle = settleCalls.at(-1)!;
    expect(settle.p_done).toBe(false);
    expect(settle.p_retry_at).toBe("2026-10-08T11:00:00.000Z");
    expect(settle.p_hold).toBe(true);
    expect(statusUpdates).toContain("pending");
    expect(statusUpdates).not.toContain("done");
  });



  it("ownership override at 03h still defers to opening", async () => {
    configureWindowReal();
    decide.mockResolvedValue({ permite: false, motivo: "conversa_de_humano", bloqueioPorAllowlist: false });
    CONFIG.opcaoComDono.ligada = true;
    CONFIG.opcaoComDono.contato = { force_human: false, ai_opt_out: false, is_blocked: false, tags: [] };
    CONFIG.opcaoComDono.conversas = [{ assigned_to_user_id: "user-1", bot_silenced_until: "infinity", status: "open" }];

    const sentLocal4 = await withClockIn("2026-10-08T04:00:00Z", () => enviarTextoFixoPendente(admin()));

    expect(sentLocal4).toBe(0);
    expect(sendMessageHandler).not.toHaveBeenCalled();
    expect(completeTurnForEnrollment.mock.calls[0]![4]).toEqual({
      kind: "deferred",
      until: new Date("2026-10-08T11:00:00Z"),
      reason: "outside_window",
    });
  });

  it("open channel on SATURDAY with weekday-only range defers to Monday", async () => {
    configureWindowReal();
    decide.mockResolvedValue({ permite: true, motivo: "autorizado" });
    const sentLocal5 = await withClockIn("2026-10-10T13:00:00Z", () => enviarTextoFixoPendente(admin()));

    expect(sentLocal5).toBe(0);
    expect(sendMessageHandler).not.toHaveBeenCalled();
    expect(completeTurnForEnrollment.mock.calls[0]![4]).toEqual({
      kind: "deferred",
      until: new Date("2026-10-12T11:00:00Z"),
      reason: "followup_send_window",
    });
    expect(settleCalls.at(-1)!.p_retry_at).toBe("2026-10-12T11:00:00.000Z");
  });

  it("INSIDE channel and flow windows sends normally", async () => {
    configureWindowReal();
    decide.mockResolvedValue({ permite: true, motivo: "autorizado" });

    const sentLocal6 = await withClockIn("2026-10-08T13:00:00Z", () => enviarTextoFixoPendente(admin()));

    expect(sentLocal6).toBe(1);
    expect(sendMessageHandler).toHaveBeenCalledOnce();
    expect(completeTurnForEnrollment.mock.calls[0]![4]).toEqual({ kind: "sent" });
    expect(settleCalls.at(-1)!.p_done).toBe(true);
  });

  it("absent published agent range preserves channel-only behavior", async () => {
    configureWindowReal();
    CONFIG.followup = null;
    decide.mockResolvedValue({ permite: true, motivo: "autorizado" });


    const sentLocal7 = await withClockIn("2026-10-10T13:00:00Z", () => enviarTextoFixoPendente(admin()));

    expect(sentLocal7).toBe(1);
    expect(sendMessageHandler).toHaveBeenCalledOnce();
  });
});

describe("enviarTextoFixoPendente — channel pacing", () => {
  it("send 200 ms ago defers with pacing_throttle without attempts", async () => {
    decide.mockResolvedValue({ permite: true, motivo: "autorizado" });
    CONFIG.ritmo.ultimoEnvioIso = "2026-10-15T15:00:00.000Z";

    const sentLocal8 = await withClockIn("2026-10-15T15:00:00.200Z", () =>
      enviarTextoFixoPendente(admin()),
    );

    expect(sentLocal8).toBe(0);
    expect(sendMessageHandler).not.toHaveBeenCalled();
    expect(completeTurnForEnrollment.mock.calls[0]![4]).toMatchObject({
      kind: "deferred",
      reason: "pacing_throttle",
    });


    expect(settleCalls.at(-1)!.p_done).toBe(false);
    expect(statusUpdates).toContain("pending");
    expect(ledgerInserts).toHaveLength(0);
  });

  it("ownership override still respects pacing (#3974)", async () => {
    decide.mockResolvedValue({ permite: false, motivo: "conversa_de_humano", bloqueioPorAllowlist: false });
    CONFIG.opcaoComDono.ligada = true;
    CONFIG.opcaoComDono.contato = { force_human: false, ai_opt_out: false, is_blocked: false, tags: [] };
    CONFIG.opcaoComDono.conversas = [{ assigned_to_user_id: "user-1", bot_silenced_until: "infinity", status: "open" }];
    CONFIG.ritmo.ultimoEnvioIso = "2026-10-15T15:00:00.000Z";

    const sentLocal9 = await withClockIn("2026-10-15T15:00:00.200Z", () => enviarTextoFixoPendente(admin()));

    expect(sentLocal9).toBe(0);
    expect(sendMessageHandler).not.toHaveBeenCalled();
    expect(completeTurnForEnrollment.mock.calls[0]![4]).toMatchObject({ kind: "deferred", reason: "pacing_throttle" });
    expect(ledgerInserts).toHaveLength(0);
  });

  it("new numbers reaching 20/day defer with daily_cap", async () => {
    decide.mockResolvedValue({ permite: true, motivo: "autorizado" });
    // `number_activated_at` nulo = idade 0 = o degrau mais conservador.
    CONFIG.ritmo.doDia = 20;

    const sentLocal10 = await withClockIn("2026-10-15T15:00:00Z", () =>
      enviarTextoFixoPendente(admin()),
    );

    expect(sentLocal10).toBe(0);
    expect(sendMessageHandler).not.toHaveBeenCalled();
    expect(completeTurnForEnrollment.mock.calls[0]![4]).toMatchObject({
      kind: "deferred",
      reason: "daily_cap",
    });
  });

  it("warmed, spaced, under-cap numbers send AND record ledger", async () => {
    decide.mockResolvedValue({ permite: true, motivo: "autorizado" });
    CONFIG.knobs.number_activated_at = "2026-01-01T00:00:00Z";
    CONFIG.ritmo.ultimoEnvioIso = "2026-10-15T14:00:00.000Z";
    CONFIG.ritmo.doDia = 3;

    const sentLocal11 = await withClockIn("2026-10-15T15:00:00Z", () =>
      enviarTextoFixoPendente(admin()),
    );

    expect(sentLocal11).toBe(1);
    expect(sendMessageHandler).toHaveBeenCalledOnce();

    expect(ledgerInserts).toHaveLength(1);
    expect(ledgerInserts[0]).toMatchObject({ channel_session_id: "sess-1" });
  });

  it("conversations without channels skip pacing reads and send", async () => {
    decide.mockResolvedValue({ permite: true, motivo: "autorizado" });
    CONFIG.sessao = null;

    const sentLocal12 = await withClockIn("2026-10-15T15:00:00Z", () =>
      enviarTextoFixoPendente(admin()),
    );

    expect(sentLocal12).toBe(1);
    expect(ledgerInserts).toHaveLength(0);
  });
});

describe("enviarTextoFixoPendente — captioned media (#2734)", () => {
  const TIME = 3_600_000;

  const CHANNEL_WITH_WINDOW = PROVIDERS_DE_MENSAGEM.find((p) => !CHANNEL_CAPABILITIES[p].freeformOutsideWindow)!;
  const withMedia = (url: string) => {
    (JOB.payload as Record<string, unknown>).fixed_media_url = url;
  };

  it("insufficiently spaced images defer without ledger entries", async () => {
    decide.mockResolvedValue({ permite: true, motivo: "autorizado" });
    withMedia("https://cdn.exemplo.com/oferta.png");
    CONFIG.ritmo.ultimoEnvioIso = "2026-10-15T15:00:00.000Z";

    const sentLocal13 = await withClockIn("2026-10-15T15:00:00.200Z", () =>
      enviarTextoFixoPendente(admin()),
    );

    expect(sentLocal13).toBe(0);
    expect(sendMessageHandler).not.toHaveBeenCalled();
    expect(completeTurnForEnrollment.mock.calls[0]![4]).toMatchObject({
      kind: "deferred",
      reason: "pacing_throttle",
    });
    expect(ledgerInserts).toHaveLength(0);
  });

  it("daily-capped image sends defer with daily_cap", async () => {
    decide.mockResolvedValue({ permite: true, motivo: "autorizado" });
    withMedia("https://cdn.exemplo.com/oferta.png");

    CONFIG.ritmo.doDia = 20;

    const sentLocal14 = await withClockIn("2026-10-15T15:00:00Z", () =>
      enviarTextoFixoPendente(admin()),
    );

    expect(sentLocal14).toBe(0);
    expect(sendMessageHandler).not.toHaveBeenCalled();
    expect(completeTurnForEnrollment.mock.calls[0]![4]).toMatchObject({
      kind: "deferred",
      reason: "daily_cap",
    });
  });

  it("sent images consume ledger quota like text", async () => {
    decide.mockResolvedValue({ permite: true, motivo: "autorizado" });
    withMedia("https://cdn.exemplo.com/oferta.png");
    CONFIG.knobs.number_activated_at = "2026-01-01T00:00:00Z";
    CONFIG.ritmo.ultimoEnvioIso = "2026-10-15T14:00:00.000Z";
    CONFIG.ritmo.doDia = 3;

    const sentLocal15 = await withClockIn("2026-10-15T15:00:00Z", () =>
      enviarTextoFixoPendente(admin()),
    );

    expect(sentLocal15).toBe(1);
    expect(sendMessageHandler.mock.calls[0]![2]).toMatchObject({ type: "image" });
    expect(ledgerInserts).toHaveLength(1);
    expect(ledgerInserts[0]).toMatchObject({ channel_session_id: "sess-1" });
  });

  it("images carry URL, MIME and text CAPTION", async () => {
    decide.mockResolvedValue({ permite: true });
    withMedia("https://cdn.exemplo.com/oferta.png");

    expect(await enviarTextoFixoPendente(admin())).toBe(1);
    expect(sendMessageHandler).toHaveBeenCalledOnce();
    expect(sendMessageHandler.mock.calls[0]![2]).toMatchObject({
      conversation_id: "conv-1",
      type: "image",
      body: "Oi, tudo bem?",
      media_url: "https://cdn.exemplo.com/oferta.png",
      media_mime: "image/png",
    });
  });

  it("unidentified URL types reject with reason and skipped step", async () => {
    decide.mockResolvedValue({ permite: true });
    withMedia("https://cdn.exemplo.com/arquivo-sem-tipo");

    expect(await enviarTextoFixoPendente(admin())).toBe(0);
    expect(sendMessageHandler).not.toHaveBeenCalled();
    const settle = settleCalls.at(-1)!;
    expect(settle.p_done).toBe(true);
    expect(String(settle.p_error)).toContain("an image");
    expect(completeTurnForEnrollment.mock.calls[0]![4]).toEqual({ kind: "skipped", reason: settle.p_error });
  });

  it("closed official 24-hour window blocks media AND text", async () => {
    decide.mockResolvedValue({ permite: true });
    CONFIG.provider = CHANNEL_WITH_WINDOW;
    CONFIG.ultimoInbound = new Date(Date.now() - 30 * TIME).toISOString();
    withMedia("https://cdn.exemplo.com/oferta.png");

    expect(await enviarTextoFixoPendente(admin())).toBe(0);
    expect(sendMessageHandler).not.toHaveBeenCalled();
    const settle = settleCalls.at(-1)!;
    expect(settle.p_done).toBe(true);
    expect(String(settle.p_error)).toContain("This channel's 24-hour window is closed:");
    expect(completeTurnForEnrollment.mock.calls[0]![4]).toEqual({ kind: "skipped", reason: settle.p_error });
  });

  it("control: open window sends the same image", async () => {
    decide.mockResolvedValue({ permite: true });
    CONFIG.provider = CHANNEL_WITH_WINDOW;
    CONFIG.ultimoInbound = new Date(Date.now() - 2 * TIME).toISOString();
    withMedia("https://cdn.exemplo.com/oferta.png");

    expect(await enviarTextoFixoPendente(admin())).toBe(1);
    expect(sendMessageHandler.mock.calls[0]![2]).toMatchObject({ type: "image" });
  });

  it("control: absent media preserves existing closed-window text behavior", async () => {
    decide.mockResolvedValue({ permite: true });
    CONFIG.provider = CHANNEL_WITH_WINDOW;
    CONFIG.ultimoInbound = new Date(Date.now() - 30 * TIME).toISOString();

    expect(await enviarTextoFixoPendente(admin())).toBe(1);
    expect(sendMessageHandler.mock.calls[0]![2]).toMatchObject({ type: "text", body: "Oi, tudo bem?" });
  });
});



describe("enviarTextoFixoPendente — commercial restriction", () => {
  beforeEach(() => {
    decide.mockResolvedValue({ permite: true, motivo: "autorizado", bloqueioPorAllowlist: false });
    JOB.payload.fixed_body = "Consigo fazer por 1.800 se fechar hoje";
  });

  it("enabled layer blocks prices; step skipped, job done", async () => {
    CONFIG.camadaComercial = true;
    expect(await enviarTextoFixoPendente(admin())).toBe(0);
    expect(sendMessageHandler).not.toHaveBeenCalled();
    expect(completeTurnForEnrollment).toHaveBeenCalledWith(
      expect.anything(), "org-1", "enr-1", "node-1",
      { kind: "skipped", reason: "The sending was refused by the service rules." },
      undefined, "job-1", expect.anything(),
    );
    expect(settleCalls).toEqual([expect.objectContaining({ p_done: true, p_error: "commercial_requires_human", p_retry_at: null })]);
  });

  it("disabled layer sends normally", async () => {
    CONFIG.camadaComercial = false;
    expect(await enviarTextoFixoPendente(admin())).toBe(1);
    expect(sendMessageHandler).toHaveBeenCalledOnce();
  });

  it("layer read failures block sending, fail-closed", async () => {
    CONFIG.camadaComercial = "falha";
    expect(await enviarTextoFixoPendente(admin())).toBe(0);
    expect(sendMessageHandler).not.toHaveBeenCalled();
  });

  it("nonprice bodies send even with layer enabled", async () => {
    CONFIG.camadaComercial = true;
    JOB.payload.fixed_body = "Oi, tudo bem?";
    expect(await enviarTextoFixoPendente(admin())).toBe(1);
  });
});

describe("enviarTextoFixoPendente — assigned-conversation override (#3974)", () => {
  const conversationWithOwner = { assigned_to_user_id: "user-1", bot_silenced_until: "infinity", status: "open" };
  const conversationWithOwnerExpired = { assigned_to_user_id: "user-1", bot_silenced_until: null, status: "open" };

  it("RED: no override + owned conversation blocks sending and settles job", async () => {
    decide.mockResolvedValue({ permite: false, motivo: "conversa_de_humano", bloqueioPorAllowlist: false });
    CONFIG.opcaoComDono.ligada = false;
    CONFIG.opcaoComDono.contato = { force_human: false, ai_opt_out: false, is_blocked: false, tags: [] };
    CONFIG.opcaoComDono.conversas = [conversationWithOwner];

    const sentLocal16 = await enviarTextoFixoPendente(admin());

    expect(sentLocal16).toBe(0);
    expect(sendMessageHandler).not.toHaveBeenCalled();
    expect(completeTurnForEnrollment).not.toHaveBeenCalled();
    expect(statusUpdates).toContain("done");
  });

  it("GREEN: override + owned conversation SENDS and completes as sent", async () => {
    decide.mockResolvedValue({ permite: false, motivo: "conversa_de_humano", bloqueioPorAllowlist: false });
    CONFIG.opcaoComDono.ligada = true;
    CONFIG.opcaoComDono.contato = { force_human: false, ai_opt_out: false, is_blocked: false, tags: [] };
    CONFIG.opcaoComDono.conversas = [conversationWithOwner];

    const sentLocal17 = await enviarTextoFixoPendente(admin());

    expect(sentLocal17).toBe(1);
    expect(sendMessageHandler).toHaveBeenCalledOnce();
    expect(completeTurnForEnrollment).toHaveBeenCalledOnce();

    expect(completeTurnForEnrollment.mock.calls[0]![4]).toEqual({ kind: "sent" });
    expect(statusUpdates).not.toContain("descartado");
  });

  it("override + unsilenced owned conversation sends as before", async () => {
    decide.mockResolvedValue({ permite: false, motivo: "conversa_de_humano", bloqueioPorAllowlist: false });
    CONFIG.opcaoComDono.ligada = true;
    CONFIG.opcaoComDono.contato = { force_human: false, ai_opt_out: false, is_blocked: false, tags: [] };
    CONFIG.opcaoComDono.conversas = [conversationWithOwnerExpired];

    expect(await enviarTextoFixoPendente(admin())).toBe(1);
  });

  it("override never bypasses contact force_human", async () => {
    decide.mockResolvedValue({ permite: false, motivo: "conversa_silenciada", bloqueioPorAllowlist: false });
    CONFIG.opcaoComDono.ligada = true;
    CONFIG.opcaoComDono.contato = { force_human: true, ai_opt_out: false, is_blocked: false, tags: [] };
    CONFIG.opcaoComDono.conversas = [conversationWithOwner];

    expect(await enviarTextoFixoPendente(admin())).toBe(0);
    expect(sendMessageHandler).not.toHaveBeenCalled();
  });

  it("override never bypasses contact AI opt-out", async () => {
    decide.mockResolvedValue({ permite: false, motivo: "conversa_silenciada", bloqueioPorAllowlist: false });
    CONFIG.opcaoComDono.ligada = true;
    CONFIG.opcaoComDono.contato = { force_human: false, ai_opt_out: true, is_blocked: false, tags: [] };
    CONFIG.opcaoComDono.conversas = [conversationWithOwner];

    expect(await enviarTextoFixoPendente(admin())).toBe(0);
    expect(sendMessageHandler).not.toHaveBeenCalled();
  });

  it("override never bypasses blocked contacts", async () => {
    decide.mockResolvedValue({ permite: false, motivo: "conversa_silenciada", bloqueioPorAllowlist: false });
    CONFIG.opcaoComDono.ligada = true;
    CONFIG.opcaoComDono.contato = { force_human: false, ai_opt_out: false, is_blocked: true, tags: [] };
    CONFIG.opcaoComDono.conversas = [conversationWithOwner];

    expect(await enviarTextoFixoPendente(admin())).toBe(0);
    expect(sendMessageHandler).not.toHaveBeenCalled();
  });

  it("override never bypasses internal-contact tags", async () => {
    decide.mockResolvedValue({ permite: false, motivo: "conversa_silenciada", bloqueioPorAllowlist: false });
    CONFIG.opcaoComDono.ligada = true;
    CONFIG.opcaoComDono.contato = {
      force_human: false,
      ai_opt_out: false,
      is_blocked: false,
      tags: ["equipe"],
      organizations: { settings: { crm: { internal_contact_tags: ["equipe"] } } },
    };
    CONFIG.opcaoComDono.conversas = [conversationWithOwner];

    expect(await enviarTextoFixoPendente(admin())).toBe(0);
    expect(sendMessageHandler).not.toHaveBeenCalled();
  });

  it("override with ownerless 5-minute silence blocks; typing is not ownership", async () => {
    decide.mockResolvedValue({ permite: false, motivo: "conversa_silenciada", bloqueioPorAllowlist: false });
    CONFIG.opcaoComDono.ligada = true;
    CONFIG.opcaoComDono.contato = { force_human: false, ai_opt_out: false, is_blocked: false, tags: [] };
    CONFIG.opcaoComDono.conversas = [
      conversationWithOwner,
      { assigned_to_user_id: null, bot_silenced_until: new Date(Date.now() + 5 * 60_000).toISOString(), status: "open" },
    ];

    expect(await enviarTextoFixoPendente(admin())).toBe(0);
    expect(sendMessageHandler).not.toHaveBeenCalled();
  });

  it("override does not bypass nonownership sem_autorizacao rejection", async () => {
    decide.mockResolvedValue({ permite: false, motivo: "sem_autorizacao", bloqueioPorAllowlist: true });
    CONFIG.opcaoComDono.ligada = true;
    CONFIG.opcaoComDono.contato = { force_human: false, ai_opt_out: false, is_blocked: false, tags: [] };
    CONFIG.opcaoComDono.conversas = [conversationWithOwner];

    expect(await enviarTextoFixoPendente(admin())).toBe(0);
  });
});
