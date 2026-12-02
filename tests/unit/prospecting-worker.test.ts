import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  generate: vi.fn(),
  send: vi.fn(),
  audit: vi.fn(),
  guard: vi.fn(),
  continuation: vi.fn(),
  boundary: vi.fn(),
  preflight: vi.fn(),
  authorize: vi.fn(),
  knobs: vi.fn(),
  open: vi.fn(),
  prospeccaoAberta: vi.fn(),
  pacing: vi.fn(),
  paradas: vi.fn(),
  prepare: vi.fn(),
  preparo: vi.fn(),
}));
vi.mock("@/app/api/v1/messages/_handler", () => ({ sendMessageHandler: mocks.send }));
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
vi.mock("@/lib/prospecting/guard", () => ({
  assertProspectingDelivery: mocks.guard,
  assertProspectingContinuation: mocks.continuation,

  vetoDoContatoAntesDaVaga: vi.fn().mockResolvedValue(null),
}));
vi.mock("@/lib/agent-engine/pacing/store", () => ({
  loadChannelKnobs: mocks.knobs,
  loadPacingState: vi.fn().mockResolvedValue({ sentToday: 0 }),
  recordSend: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/agent-engine/pacing/engine", () => ({
  janelaDeEnvioAberta: mocks.open,
  janelaDeProspeccaoAberta: mocks.prospeccaoAberta,
  decidePacing: mocks.pacing,
  proximaAberturaDaJanela: () => new Date(Date.now() + 3600000),
  proximaAberturaDaProspeccao: () => new Date(Date.now() + 3600000),
  warmupCapFor: (age: number, steps: Array<{ minAgeDays: number; cap: number | null }>) => {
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
vi.mock("@/lib/prospecting/store", () => ({
  withProspectingLock: vi.fn(),
  synchronizeSearch: vi.fn(),
  validateConfig: vi.fn().mockResolvedValue(undefined),
  prepararCandidatoNoEnvio: mocks.prepare,
}));


vi.mock("@/lib/prospecting/preparo", () => ({ prepararCandidatos: mocks.preparo }));
import { sendNextCandidate, tickProspecting } from "@/lib/prospecting/worker";
import { rodapeDeSaida } from "@/lib/prospecting/rodape-de-saida";
import { ProspectingError } from "@/lib/prospecting/provider";
import { OrgNaoOperanteError } from "@/lib/organizacao/operante";
import { withProspectingLock } from "@/lib/prospecting/store";
import type { Campaign } from "@/lib/prospecting/store";
const id = "10000000-0000-4000-8000-000000000001";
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
  conversation_id: id,
  message_id: "stable-message",
  phone: "+5511999990000",
  service_boundary: { conversation_id: id },
  data: { name: "Example", socials: [] },
};
function database(
  counts = {
    campaign: 0,
    total: 0,
    retry_at: null as Date | null,
    last_attempt: null as Date | null,
  },
  row: Record<string, unknown> = candidate,
  agent: Record<string, unknown> = { published_version_id: id, operation_revision: 1 },
) {
  return {
    query: vi.fn(async (sql: string, paramsLocal?: unknown[]) => {
      if (sql.startsWith("select daily_message_limit"))
        return { rows: [{ daily_message_limit: 50 }] };
      if (sql.includes("count(*) filter")) return { rows: [counts] };
      if (sql.startsWith("select * from prospecting_candidates")) return { rows: [row] };
      if (/^select (a\.)?published_version_id/.test(sql)) return { rows: [agent] };
      return { rows: [] };
    }),
  };
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.knobs.mockResolvedValue({ knobs: {} });
  mocks.open.mockReturnValue(true);
  mocks.prospeccaoAberta.mockReturnValue(true);
  mocks.pacing.mockReturnValue({ allow: true, waitMs: 0 });
  mocks.preflight.mockResolvedValue({ permite: true });
  mocks.guard.mockResolvedValue(undefined);
  mocks.continuation.mockResolvedValue(undefined);
  mocks.boundary.mockResolvedValue(undefined);
  mocks.generate.mockResolvedValue({
    ok: true,
    texto: "Olá. Posso entender como vocês atendem hoje?",
  });
  mocks.authorize.mockResolvedValue({ ok: true });
  mocks.send.mockResolvedValue({ status: "sent" });
});
describe("gradual outreach", () => {
  it("sends one candidate with stable identity and the mandatory last-moment guard", async () => {
    const db = database();
    await sendNextCandidate({} as never, db as never, {} as never, campaign);
    expect(mocks.send).toHaveBeenCalledTimes(1);
    expect(mocks.send.mock.calls[0]?.[1]).toMatchObject({
      internalMessageId: "stable-message",
      prospectingDelivery: { candidateId: "candidate" },
      agentOperation: { agentId: id },
    });
    expect(mocks.guard).toHaveBeenCalledTimes(2);
    expect(db.query.mock.calls.some(([q]) => q.includes("attempted_at=now()"))).toBe(true);
  });
  it("audits the approach that LEFT, with pointers and without PII", async () => {
    await sendNextCandidate({} as never, database() as never, {} as never, campaign);
    expect(mocks.audit).toHaveBeenCalledTimes(1);
    const entry = mocks.audit.mock.calls[0]?.[0];
    expect(entry).toMatchObject({
      action: "prospecting.approach_sent",
      resourceType: "prospecting_candidate",
      resourceId: "candidate",
      metadata: { campaign_id: campaign.id, sent: true },
    });
    const text = JSON.stringify(entry);
    expect(text, "telefone ou texto da mensagem na trilha seria PII a mais").not.toMatch(
      /Posso entender como vocês atendem|\+55/,
    );
  });

  it("DO NOT audit when the tick has not approached anyone (ceiling hit)", async () => {
    await sendNextCandidate(
      {} as never,
      database({ campaign: 10, total: 10, retry_at: new Date(), last_attempt: null }) as never,
      {} as never,
      campaign,
    );
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.audit, "rodada sem efeito não é mutação — não audita").not.toHaveBeenCalled();
  });

  it.each([
    { campaign: 10, total: 10 },
    { campaign: 1, total: 50 },
  ])("stops at campaign or organization limit %j", async (counts) => {
    await sendNextCandidate(
      {} as never,
      database({ ...counts, retry_at: new Date(), last_attempt: null }) as never,
      {} as never,
      campaign,
    );
    expect(mocks.generate).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
  });
  it("asks for rhythm as prospection: the generic gate does not veto the Sunday that the days themselves released", async () => {
    await sendNextCandidate({} as never, database() as never, {} as never, campaign);
    expect(mocks.pacing).toHaveBeenCalledWith(expect.objectContaining({ prospeccao: true }));
  });
  it("keeps spacing across campaign switches", async () => {
    await sendNextCandidate(
      {} as never,
      database({ campaign: 0, total: 1, retry_at: null, last_attempt: new Date() }) as never,
      {} as never,
      campaign,
    );
    expect(mocks.generate).not.toHaveBeenCalled();
  });
  it("stops outside the configured window", async () => {
    mocks.prospeccaoAberta.mockReturnValue(false);
    const db = database();
    await sendNextCandidate({} as never, db as never, {} as never, campaign);
    expect(mocks.send).not.toHaveBeenCalled();

    expect(
      db.query.mock.calls.some(
        ([q]) => q.includes("update prospecting_campaigns set next_send_at=$3"),
      ),
    ).toBe(true);
    expect(mocks.audit).not.toHaveBeenCalled();
  });
  it("fails closed when channel settings cannot be read", async () => {
    mocks.knobs.mockRejectedValue(new Error("database unavailable"));
    await expect(
      sendNextCandidate({} as never, database() as never, {} as never, campaign),
    ).rejects.toThrow();
    expect(mocks.generate).not.toHaveBeenCalled();
  });
  it("does not send when campaign pauses while the model generates", async () => {
    mocks.guard.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("paused"));
    await expect(
      sendNextCandidate({} as never, database() as never, {} as never, campaign),
    ).rejects.toThrow("paused");
    expect(mocks.generate).toHaveBeenCalledTimes(1);
    expect(mocks.send).not.toHaveBeenCalled();
  });
  it("does not bypass channel pre-go-live restrictions", async () => {
    mocks.preflight.mockResolvedValue({ permite: false, motivo: "restricted" });
    await expect(
      sendNextCandidate({} as never, database() as never, {} as never, campaign),
    ).rejects.toThrow("restricted");
    expect(mocks.generate).not.toHaveBeenCalled();
  });
  it("records uncertain sends as failures without retrying", async () => {
    mocks.send.mockResolvedValue({ status: "queued" });
    const db = database();
    await sendNextCandidate({} as never, db as never, {} as never, campaign);
    expect(mocks.send).toHaveBeenCalledTimes(1);
    expect(
      db.query.mock.calls.some(([q]) => q.startsWith("update messages set status='failed'")),
    ).toBe(true);
  });

  it("unconfirmed shipment does not mark count or reserve", async () => {
    mocks.send.mockResolvedValue({ status: "failed" });
    const db = database();
    await sendNextCandidate({} as never, db as never, {} as never, campaign);
    const updates = db.query.mock.calls
      .map(([q]) => q)
      .filter((q) => q.includes("automatic_sends = case when"));
    expect(updates.length).toBe(1);

    const params = (db.query.mock.calls.find(([q]) => q.includes("automatic_sends = case when")) as [string, unknown[]] | undefined)?.[1];
    expect(params?.[2]).toBe("failed");

    expect(updates[0]!).not.toContain("automatic_sends=1");
    expect(updates[0]!).not.toContain("exit_offered_at=now()");
  });

  it("first_message mode (default): body takes output", async () => {
    const db = database();
    await sendNextCandidate({} as never, db as never, {} as never, campaign);
    const body = mocks.send.mock.calls[0]?.[2]?.body as string;
    expect(body).toContain("PARAR");
  });

  it("second_message mode: body is the raw text (without STOP) and the instruction brings the sentence without offer", async () => {
    const late = {
      ...campaign,
      config: { ...campaign.config, exit_offer: "second_message" },
    } as Campaign;
    const db = database();
    await sendNextCandidate({} as never, db as never, {} as never, late);
    const body = mocks.send.mock.calls[0]?.[2]?.body as string;
    expect(body).not.toContain("PARAR");
    const instruction = mocks.generate.mock.calls[0]?.[2]?.instrucao as string;
    expect(instruction).toContain("does NOT present a service");
  });

  it("config without exit_offer behaves like first_message", async () => {
    const withoutKey = {
      ...campaign,
      config: { ...campaign.config },
    } as Campaign;
    delete (withoutKey.config as Record<string, unknown>).exit_offer;
    const db = database();
    await sendNextCandidate({} as never, db as never, {} as never, withoutKey);
    const body = mocks.send.mock.calls[0]?.[2]?.body as string;
    expect(body).toContain("PARAR");
    const instruction = mocks.generate.mock.calls[0]?.[2]?.instrucao as string;
    expect(instruction).not.toContain("does NOT present a service");
  });

  it("second_message mode: data from the 1st message does not include Audit, Detail or Draft", async () => {
    const verificadoIn = new Date().toISOString();
    const audited = {
      ...candidate,
      data: {
        name: "Example",
        socials: [],
        website: "https://example.test/",
        site: {
          ver: 1,


          classe: "fora-do-ar",
          problemas: ["dns-morto"],
          checklist: { tem: [], falta: [] },
          final_url: "https://example.test/",
          http_status: null,
          tempo_ms: 300,
          conteudo_resumo: "Página de erro do servidor",
          pagespeed: null,
          verificado_em: verificadoIn,
          provisorio: false,
          tentativas: 0,
        },
        previa: {
          texto: "RASCUNHO-COM-OFERTA",
          baseada_em: `fora-do-ar@${verificadoIn}`,
          gerada_em: verificadoIn,
          agente_id: id,
        },
      },
    };
    const dataDoModo = async (modo: "first_message" | "second_message") => {
      vi.clearAllMocks();
      mocks.generate.mockResolvedValue({ ok: true, texto: "Olá. Falo com a Example?" });
      const withModo = { ...campaign, config: { ...campaign.config, exit_offer: modo } } as Campaign;
      await sendNextCandidate({} as never, database(undefined, audited) as never, {} as never, withModo);
      return mocks.generate.mock.calls[0]?.[2]?.dados as Record<string, string>;
    };
    const first = await dataDoModo("first_message");
    expect(Object.keys(first)).toEqual(expect.arrayContaining(["Audit", "Details", "Rascunho de abordagem"]));
    const second = await dataDoModo("second_message");
    expect(second["Company"]).toBe("Example");
    for (const key of ["Audit", "Details", "Rascunho de abordagem"]) expect(second).not.toHaveProperty(key);
  });
});

describe("cold approach follows Agent Response Style (issue #2665)", () => {
  const textTemplate =
    "Olá! Somos a Acme e ajudamos lojas como a de vocês a vender mais.\n\n" +
    "Queria entender como vocês atendem hoje.";

  const MAX = 60;
  const versionWithStyle = {
    published_version_id: id,
    operation_revision: 1,
    split_messages: true,
    split_max_chars: MAX,
  };
  const sleep = vi.fn().mockResolvedValue(undefined);

  it("comes out in SEVERAL short bubbles, with the exit in the FIRST and the receipt in the FIRST", async () => {
    mocks.generate.mockResolvedValue({ ok: true, texto: textTemplate });
    mocks.send.mockResolvedValue({ status: "sent", id: "balao" });
    const db = database(undefined, candidate, versionWithStyle);
    await sendNextCandidate({} as never, db as never, {} as never, campaign, sleep);

    const corpos = mocks.send.mock.calls.map(([, , input]) => String(input?.body));
    expect(corpos.length, "a abordagem saiu em uma mensagem só").toBeGreaterThan(1);
    for (const bodyLocal of corpos.slice(1))
      expect(
        bodyLocal.length,
        `bolha acima do teto configurado (${MAX}): ${bodyLocal}`,
      ).toBeLessThanOrEqual(MAX);
    expect(corpos[0]!.length).toBeLessThanOrEqual(MAX + rodapeDeSaida(null).length + 2);


    const added = corpos.join(" ");
    expect(added).toContain("vender mais.");
    expect(added).toContain("atendem hoje.");

    expect(corpos[0], "a saída não está na 1ª bolha").toContain("reply PARAR");
    expect(
      corpos.at(-1),
      "a saída voltou a depender da ÚLTIMA bolha — o defeito medido na revisão do PR",
    ).not.toContain("reply PARAR");

    expect(mocks.send.mock.calls[0]?.[1]).toMatchObject({
      internalMessageId: "stable-message",
      prospectingDelivery: { candidateId: "candidate" },
    });
    for (const [, ctx] of mocks.send.mock.calls.slice(1))
      expect(ctx, "bolha seguinte reusando o id estável da primeira").not.toHaveProperty(
        "internalMessageId",
      );

    for (const [, ctx] of mocks.send.mock.calls.slice(1))
      expect(
        ctx,
        "guarda de primeiro contato de novo numa bolha seguinte: pausa a campanha no 1º contato",
      ).not.toHaveProperty("prospectingDelivery");
    expect(mocks.continuation).toHaveBeenCalledTimes(corpos.length - 1);
    for (const call of mocks.continuation.mock.calls)
      expect(call[1]).toMatchObject({ candidateId: "candidate", conversationId: id });



    expect(sleep, "bolhas seguidas sem pausa é cadência de robô").toHaveBeenCalledTimes(
      corpos.length - 1,
    );
  });

  async function bubblesWithExitOffer(modo: "first_message" | "second_message") {
    mocks.generate.mockResolvedValue({ ok: true, texto: textTemplate });
    mocks.send.mockResolvedValue({ status: "sent", id: "balao" });
    const chosen = {
      ...campaign,
      config: { ...campaign.config, exit_offer: modo },
    } as Campaign;
    const db = database(undefined, candidate, versionWithStyle);
    await sendNextCandidate({} as never, db as never, {} as never, chosen, sleep);
    return {
      corpos: mocks.send.mock.calls.map(([, , input]) => String(input?.body)),
      db,
    };
  }

  it("exit_offer=first_message: the footer exits in the 1st bubble and the reservation is saved in this send", async () => {
    const { corpos, db } = await bubblesWithExitOffer("first_message");
    expect(corpos.length, "a abordagem saiu em uma mensagem só").toBeGreaterThan(1);
    expect(corpos[0], "a saída não está na 1ª bolha").toContain("reply PARAR");


    const reservation = db.query.mock.calls.find(([q]) => q.includes("exit_offered_at"));
    expect(String(reservation?.[0])).toContain("and true then now()");
  });

  it("exit_offer=second_message: the 1st bubble comes out WITHOUT the footer — the output is from the 2nd message", async () => {
    const { corpos, db } = await bubblesWithExitOffer("second_message");
    expect(corpos.length, "a abordagem saiu em uma mensagem só").toBeGreaterThan(1);
    for (const bodyLocal of corpos)
      expect(
        bodyLocal,
        "o rodapé saiu sem a configuração mandar: a saída seria oferecida duas vezes",
      ).not.toContain("reply PARAR");


    const added = corpos.join(" ");
    expect(added).toContain("vender mais.");
    expect(added).toContain("atendem hoje.");


    expect(mocks.continuation).toHaveBeenCalledTimes(corpos.length - 1);
    expect(sleep).toHaveBeenCalledTimes(corpos.length - 1);

    const reservation = db.query.mock.calls.find(([q]) => q.includes("exit_offered_at"));
    expect(String(reservation?.[0])).toContain("and false then now()");
  });

  it("without the style turned on, the approach continues to output in ONE message (does not regress)", async () => {
    mocks.generate.mockResolvedValue({ ok: true, texto: textTemplate });
    await sendNextCandidate(
      {} as never,
      database(undefined, candidate, {
        published_version_id: id,
        operation_revision: 1,
        split_messages: false,
      }) as never,
      {} as never,
      campaign,
      sleep,
    );
    expect(mocks.send).toHaveBeenCalledTimes(1);
    const bodyLocal = String(mocks.send.mock.calls[0]?.[2]?.body);
    expect(bodyLocal.startsWith(textTemplate)).toBe(true);
    expect(bodyLocal).toContain("reply PARAR");
    expect(mocks.send.mock.calls[0]?.[1]).toMatchObject({ internalMessageId: "stable-message" });
    expect(sleep).not.toHaveBeenCalled();
  });

  it("agent whose line does not include fields (old clone) continues in a single balloon", async () => {
    await sendNextCandidate(
      {} as never,
      database(undefined, candidate, { published_version_id: id, operation_revision: 1 }) as never,
      {} as never,
      campaign,
      sleep,
    );
    expect(mocks.send).toHaveBeenCalledTimes(1);
  });

  it("the approach leaves a MAXIMUM of 3 messages: what passes follows together in the last one (#1724)", async () => {


    const paragraphs = ["Um.", "Dois.", "Três.", "Quatro.", "Cinco."];
    mocks.generate.mockResolvedValue({ ok: true, texto: paragraphs.join("\n\n") });
    mocks.send.mockResolvedValue({ status: "sent", id: "balao" });
    const db = database(undefined, candidate, { ...versionWithStyle, split_max_chars: 600 });
    await sendNextCandidate({} as never, db as never, {} as never, campaign, sleep);

    expect(mocks.send, "passou do teto de mensagens do turno").toHaveBeenCalledTimes(3);
    const last = String(mocks.send.mock.calls[2]?.[2]?.body);
    for (const rest of ["Três.", "Quatro.", "Cinco."])
      expect(last, "o que passou do teto se perdeu").toContain(rest);
  });

  it("the 2nd bubble not confirmed FOR sending, and the application counts as addressed (the 1st arrived)", async () => {
    mocks.generate.mockResolvedValue({ ok: true, texto: textTemplate });


    let bubble = 0;
    mocks.send.mockImplementation(async () => ({
      status: bubble++ === 0 ? "sent" : "queued",
      id: `balao-${bubble}`,
    }));
    const db = database(undefined, candidate, versionWithStyle);
    await sendNextCandidate({} as never, db as never, {} as never, campaign, sleep);

    expect(mocks.send, "seguiu mandando bolha após o envio não confirmado").toHaveBeenCalledTimes(2);
    const failure = db.query.mock.calls.find(([q]) =>
      String(q).startsWith("update messages set status='failed'"),
    );
    expect(failure?.[1]).toContain("balao-2");


    const candidatura = db.query.mock.calls.find(([q]) =>
      String(q).startsWith("update prospecting_candidates set status=$3"),
    );
    expect(candidatura?.[1], "quem recebeu a 1ª bolha ficou como falha").toEqual([
      id,
      "candidate",
      "sent",
      null,
    ]);
    expect(mocks.audit).toHaveBeenCalledTimes(1);
    expect(mocks.audit.mock.calls[0]?.[0]).toMatchObject({
      action: "prospecting.approach_sent",
      metadata: { sent: false, bubbles_sent: 1, bubbles_total: 3 },
    });
  });

  it("second_message with the 2nd bubble not confirmed: the application remains `sent` and the output of the 2nd message remains guaranteed", async () => {
    mocks.generate.mockResolvedValue({ ok: true, texto: textTemplate });
    let bubble = 0;
    mocks.send.mockImplementation(async () => ({
      status: bubble++ === 0 ? "sent" : "queued",
      id: `balao-${bubble}`,
    }));
    const second = {
      ...campaign,
      config: { ...campaign.config, exit_offer: "second_message" },
    } as Campaign;
    const db = database(undefined, candidate, versionWithStyle);
    await sendNextCandidate({} as never, db as never, {} as never, second, sleep);

    const [sql, params] = db.query.mock.calls.find(([q]) =>
      String(q).startsWith("update prospecting_candidates set status=$3"),
    ) as [string, unknown[]];


    expect(params, "a apresentação chegou e a saída nunca viria").toEqual([
      id,
      "candidate",
      "sent",
      null,
    ]);
    expect(sql).toContain("automatic_sends = case when $3 = 'sent' then 1");
    expect(sql, "reservou a saída que este modo serve na 2ª mensagem").toContain(
      "and false then now()",
    );
  });

  it("a following bubble that LAUNCHES when sending to just this candidate: it does not pause the campaign or lose track", async () => {
    mocks.generate.mockResolvedValue({ ok: true, texto: textTemplate });
    let bubble = 0;
    mocks.send.mockImplementation(async () => {
      if (bubble++ > 0) throw new Error("agente pausado entre as bolhas");
      return { status: "sent", id: "balao-1" };
    });
    const db = database(undefined, candidate, versionWithStyle);

    await sendNextCandidate({} as never, db as never, {} as never, campaign, sleep);

    const candidatura = db.query.mock.calls.find(([q]) =>
      String(q).startsWith("update prospecting_candidates set status=$3"),
    );
    expect(candidatura?.[1]).toEqual([id, "candidate", "sent", null]);
    expect(mocks.audit.mock.calls[0]?.[0]).toMatchObject({
      action: "prospecting.approach_sent",
      metadata: { sent: false, bubbles_sent: 1, bubbles_total: 3 },
    });
  });

  it("the person responds between bubbles: STOP without pausing the campaign and record what came out", async () => {
    mocks.generate.mockResolvedValue({ ok: true, texto: textTemplate });
    mocks.send.mockResolvedValue({ status: "sent", id: "balao" });


    mocks.continuation.mockRejectedValueOnce(
      new ProspectingError(
        "A pessoa respondeu ou o atendimento foi assumido; a abordagem parou aqui.",
        409,
        "candidato",
      ),
    );
    const db = database(undefined, candidate, versionWithStyle);
    await sendNextCandidate({} as never, db as never, {} as never, campaign, sleep);



    expect(mocks.send).toHaveBeenCalledTimes(1);
    const candidatura = db.query.mock.calls.find(([q]) =>
      String(q).startsWith("update prospecting_candidates set status=$3"),
    );
    expect(candidatura?.[1]).toEqual([id, "candidate", "sent", null]);
    expect(mocks.audit.mock.calls[0]?.[0]).toMatchObject({
      metadata: {
        sent: false,
        bubbles_sent: 1,
        bubbles_total: 3,
        stopped_reason: "A pessoa respondeu ou o atendimento foi assumido; a abordagem parou aqui.",
      },
    });
  });
});

describe("prospecting tick × stopped organization", () => {
  it("excludes NO SQL stops, via fn_org_operante, before the limit — without list of ids in the query (issue #2015)", async () => {
    const query = vi.fn(async (sqlLocal: string, paramsLocal?: unknown[]) => ({ rows: [] }));
    await tickProspecting({ query } as never, {} as never);
    const [sql, params] = query.mock.calls[0]!;
    expect(sql).toMatch(/fn_org_operante/);
    expect(sql.indexOf("fn_org_operante")).toBeLessThan(sql.indexOf("limit 20"));


    expect(sql).not.toMatch(/organization_id <> all/);
    expect(params ?? []).toEqual([]);
  });

  it("the tick organization query (the one for running campaigns) does not affect data->'site'", async () => {
    const query = vi.fn(async (sqlLocal: string, paramsLocal?: unknown[]) => ({ rows: [] }));
    await tickProspecting({ query } as never, {} as never);
    const [sql] = query.mock.calls[0]!;
    expect(sql).not.toMatch(/data->'site'/);
    expect(sql).toMatch(/status='running'/);
  });
});

describe("prospecting tick × organization that stops mid-send", () => {
  function tickWithSendThatFailure(error: Error) {
    mocks.paradas.mockResolvedValue([]);
    mocks.send.mockRejectedValueOnce(error);
    const base = database();
    const db = {
      query: vi.fn(async (sql: string) =>
        sql.startsWith("select * from prospecting_campaigns where organization_id=$1 and status='running'")
          ? { rows: [campaign] }
          : base.query(sql),
      ),
    };
    (withProspectingLock as unknown as ReturnType<typeof vi.fn>).mockImplementation(
      async (poolLocal: unknown, orgLocal: unknown, fn: (d: unknown) => Promise<unknown>) => fn(db),
    );
    const pool = { query: vi.fn(async () => ({ rows: [{ organization_id: id }] })) };
    return { db, rodar: () => tickProspecting(pool as never, {} as never) };
  }
  const recorded = (db: { query: ReturnType<typeof vi.fn> }, excerpt: string) =>
    db.query.mock.calls.some(([sql]) => String(sql).includes(excerpt));

  it("OrgNaoOperanteError in sending DOES NOT pause the campaign or burn the candidate: he returns to the queue", async () => {
    const { db, rodar: run } = tickWithSendThatFailure(new OrgNaoOperanteError(id, "suspended"));
    await run();
    expect(mocks.send).toHaveBeenCalledTimes(1);
    expect(recorded(db, "status='paused'")).toBe(false);
    expect(recorded(db, "update prospecting_candidates set status='failed',error=$3")).toBe(false);
    expect(recorded(db, "update prospecting_candidates set status='queued'")).toBe(true);
  });

  it("\"always human service\" (`autorizou:false`): DO NOT send, just mark the company and the campaign continues", async () => {
    const { db, rodar: run } = tickWithSendThatFailure(new Error("não devia chegar ao envio"));


    mocks.send.mockReset();
    mocks.send.mockResolvedValue({ status: "sent" });
    mocks.authorize.mockResolvedValue({ ok: true, autorizou: false });
    await run();
    expect(mocks.send).not.toHaveBeenCalled();
    expect(recorded(db, "status='paused'")).toBe(false);
    const failed = db.query.mock.calls.find(([sql]) =>
      String(sql).startsWith("update prospecting_candidates set status='failed',error=$3"),
    ) as unknown[] | undefined;
    expect((failed?.[1] as unknown[] | undefined)?.[2]).toBe("The AI can't serve this contact.");
  });

  it("control: unexpected sending failure keeps pausing the campaign and marking the candidate failed", async () => {
    const { db, rodar: run } = tickWithSendThatFailure(new Error("provider down"));
    await run();
    expect(recorded(db, "status='paused'")).toBe(true);
    expect(recorded(db, "update prospecting_candidates set status='failed',error=$3")).toBe(true);
  });
});

describe("funnel only for shipping (`funnel_entry: on_send`)", () => {
  const inSend = {
    ...campaign,
    config: { ...campaign.config, funnel_entry: "on_send" },
  } as Campaign;

  const inQueue = {
    id: "candidate",
    contact_id: null,
    lead_id: null,
    conversation_id: null,
    service_boundary: null,
    message_id: "stable-message",
    phone: "+5511999990000",
    data: { name: "Example", socials: [] },
  };

  it("prepares the company BEFORE generating and sending, and sends with the data that the preparation created", async () => {
    mocks.prepare.mockResolvedValue(candidate);
    const db = database(undefined, inQueue);
    await sendNextCandidate({} as never, db as never, {} as never, inSend);
    expect(mocks.prepare).toHaveBeenCalledTimes(1);
    expect(mocks.prepare.mock.calls[0]?.[4]).toMatchObject({
      id: "candidate",
      conversation_id: null,
    });
    expect(mocks.send).toHaveBeenCalledTimes(1);
    const before = mocks.prepare.mock.invocationCallOrder[0] ?? Infinity;
    expect(before, "criar a pegada vem antes do envio").toBeLessThan(
      mocks.send.mock.invocationCallOrder[0] ?? 0,
    );
    expect(mocks.send.mock.calls[0]?.[2]).toMatchObject({ conversation_id: id });
  });

  it("company that left the queue on the way (skipped or rejected by the CRM): does not generate, does not send, does not record an attempt", async () => {
    mocks.prepare.mockResolvedValue(null);
    const db = database(undefined, inQueue);
    await sendNextCandidate({} as never, db as never, {} as never, inSend);
    expect(mocks.generate).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
    expect(
      db.query.mock.calls.some(([q]) => String(q).includes("attempted_at=now()")),
      "sem tentativa: a próxima rodada pega a seguinte",
    ).toBe(false);
  });

  it("company that already has conversations is not prepared again", async () => {
    const db = database(undefined, candidate);
    await sendNextCandidate({} as never, db as never, {} as never, inSend);
    expect(mocks.prepare).not.toHaveBeenCalled();
    expect(mocks.send).toHaveBeenCalledTimes(1);
  });

  it("in `on_start` mode (the default) the preparation never runs, not even for those who are not talking", async () => {
    const db = database(undefined, inQueue);
    await expect(
      sendNextCandidate({} as never, db as never, {} as never, campaign),
    ).rejects.toMatchObject({ escopo: "candidato" });
    expect(mocks.prepare).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
  });
});

describe("funnel only when sending: checking the channel comes BEFORE creating anything", () => {
  const inSend = {
    ...campaign,
    config: { ...campaign.config, funnel_entry: "on_send" },
  } as Campaign;
  const inQueue = {
    id: "candidate",
    contact_id: null,
    lead_id: null,
    conversation_id: null,
    service_boundary: null,
    message_id: "stable-message",
    phone: "+5511999990000",
    data: { name: "Example", socials: [] },
  };

  it("channel that refuses the approach: the campaign pauses WITHOUT leaving contact, business or conversation", async () => {
    mocks.preflight.mockResolvedValue({ permite: false, motivo: "telefone fora da lista liberada" });
    const db = database(undefined, inQueue);
    await expect(
      sendNextCandidate({} as never, db as never, {} as never, inSend),
    ).rejects.toThrow("The channel doesn't allow this outreach yet");
    expect(mocks.prepare, "recusa do canal vem antes de qualquer criação").not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("the check uses the company's phone number which is still only in the queue", async () => {
    mocks.prepare.mockResolvedValue(candidate);
    await sendNextCandidate({} as never, database(undefined, inQueue) as never, {} as never, inSend);
    expect(mocks.preflight.mock.calls[0]?.[1]).toMatchObject({
      contactPhoneNumber: "+5511999990000",
    });
    const check = mocks.preflight.mock.invocationCallOrder[0] ?? Infinity;
    expect(check).toBeLessThan(mocks.prepare.mock.invocationCallOrder[0] ?? 0);
  });
});

describe("#4170: channel refusal pauses the campaign with text from people", () => {
  const inQueue = {
    id: "candidate",
    contact_id: null,
    lead_id: null,
    conversation_id: null,
    service_boundary: null,
    message_id: "stable-message",
    phone: "+551****0000",
    data: { name: "Example", socials: [] },
  };

  it("outside the test list: says test mode and where to release, and does NOT show the code", async () => {
    mocks.preflight.mockResolvedValue({ permite: false, motivo: "fora_da_lista_de_teste" });
    let error: unknown;
    try {
      await sendNextCandidate(
        {} as never,
        database(undefined, inQueue) as never,
        {} as never,
        campaign,
      );
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(ProspectingError);
    const message = (error as ProspectingError).message;
    expect(message).toContain("This number is in test mode");
    expect(message).toContain("only talks to numbers on the test list");
    expect(message).toContain("Set up AI access");
    expect(message).toContain("Open support to the public");
    expect(message, "o código interno não é texto de tela").not.toContain(
      "fora_da_lista_de_teste",
    );
  });

  it("unknown reason: raw code continues (negative control, no made-up phrase)", async () => {
    mocks.preflight.mockResolvedValue({
      permite: false,
      motivo: "telefone fora da lista liberada",
    });
    await expect(
      sendNextCandidate({} as never, database(undefined, inQueue) as never, {} as never, campaign),
    ).rejects.toThrow("The channel doesn't allow this outreach yet: telefone fora da lista liberada.");
  });

  it("preflight that allows: nothing changes — sending happens and the campaign does not pause", async () => {
    mocks.preflight.mockResolvedValue({ permite: true, motivo: "numero_de_teste" });
    const db = database();
    await sendNextCandidate({} as never, db as never, {} as never, campaign);
    expect(mocks.send).toHaveBeenCalledTimes(1);
    expect(
      db.query.mock.calls.some(([q]) => String(q).includes("set status='paused'")),
      "campanha pausada sem recusa",
    ).toBe(false);
  });
});

describe("the cold approach takes the strategy and the preview saved (paired with the screen)", () => {
  const withPreview = {
    ...candidate,
    data: {
      name: "Example",
      website: null,
      site: null,
      socials: [],
      previa: {
        texto: "Rascunho guardado pela tela",
        baseada_em: "sem-site@derivado",
        gerada_em: "2026-10-11T09:00:00.000Z",

        agente_id: id,
      },
    },
  };

  it("F) the preview written by ANOTHER agent (the default) will not go: the submission writes from scratch", async () => {
    const ofOther = {
      ...withPreview,
      data: {
        ...withPreview.data,
        previa: { ...withPreview.data.previa, agente_id: "11111111-1111-4111-8111-111111111111" },
      },
    };
    await sendNextCandidate({} as never, database(undefined, ofOther) as never, {} as never, campaign);
    const args = mocks.generate.mock.calls[0]![2] as { dados: Record<string, string> };
    expect(args.dados["Rascunho de abordagem"]).toBeUndefined();
  });

  it("F) passes the strategy in the instruction and the draft in the data", async () => {
    await sendNextCandidate({} as never, database(undefined, withPreview) as never, {} as never, campaign);
    expect(mocks.generate).toHaveBeenCalledTimes(1);
    const args = mocks.generate.mock.calls[0]![2] as {
      instrucao: string;
      dados: Record<string, string>;
    };
    expect(args.dados["Rascunho de abordagem"]).toBe("Rascunho guardado pela tela");

    expect(args.instrucao).toContain("No website");
    expect(args.instrucao).toContain("Outreach strategy defined");
  });

  it("F) without a saved preview, the draft won’t go — but the strategy keeps going", async () => {
    await sendNextCandidate({} as never, database() as never, {} as never, campaign);
    const args = mocks.generate.mock.calls[0]![2] as {
      instrucao: string;
      dados: Record<string, string>;
    };
    expect(args.dados["Rascunho de abordagem"]).toBeUndefined();
    expect(args.instrucao).toContain("No website");
  });
});

describe("tick × automatic preparation (B2)", () => {
  const ORG = "10000000-0000-4000-8000-00000000000a";
  const ORG_B = "10000000-0000-4000-8000-00000000000b";
  type Body = (d: unknown) => Promise<unknown>;

  function build(opts: { segundaConsulta?: string[]; preparoFalhaEm?: string } = {}) {
    mocks.paradas.mockResolvedValue([]);
    const order: string[] = [];
    const base = database();
    const db = {
      query: vi.fn(async (sql: string) =>
        sql.startsWith("select * from prospecting_campaigns where organization_id=$1 and status='running'")
          ? { rows: [campaign] }
          : base.query(sql),
      ),
    };
    (withProspectingLock as unknown as ReturnType<typeof vi.fn>).mockImplementation(
      async (poolLocal: unknown, org: string, fn: Body) => {
        order.push(`bloqueio:${org}`);
        const r = await fn(db);
        order.push(`fim-bloqueio:${org}`);
        return r;
      },
    );
    mocks.preparo.mockImplementation(async (p: unknown, _a: unknown, org: string) => {
      order.push(`preparo:${org}`);
      if (org === opts.preparoFalhaEm) throw new Error("preparo caiu");
      return { sites: 0, previas: 0, pulou: false };
    });
    const sqls: string[] = [];
    const pool = {
      query: vi.fn(async (sql: string) => {
        sqls.push(sql);
        if (sql.includes("'draft'"))
          return { rows: (opts.segundaConsulta ?? []).map((organization_id) => ({ organization_id })) };
        return { rows: [{ organization_id: ORG }] };
      }),
    };
    return { pool, ordem: order, sqls, db };
  }

  it("organization only with campaign in draft/paused and pending enters the round (only in preparation)", async () => {
    const { pool, ordem: order } = build({ segundaConsulta: [ORG_B] });
    await tickProspecting(pool as never, {} as never);
    expect(order).toContain(`preparo:${ORG_B}`);

    expect(order).not.toContain(`bloqueio:${ORG_B}`);
  });

  it("the second consultation is cheap, filters operative and limits 20, and the first one remained as it was", async () => {
    const { pool, sqls } = build({ segundaConsulta: [ORG_B] });
    await tickProspecting(pool as never, {} as never);
    expect(sqls).toHaveLength(2);
    expect(sqls[0]).toMatch(/pc\.status='running' or pc\.search_status in \('starting','running'\)/);
    expect(sqls[0]).not.toContain("'draft'");
    const second = sqls[1]!;
    expect(second).toContain("'draft','paused'");
    expect(second).toContain("fn_org_operante");
    expect(second).toMatch(/limit 20/);
    expect(second).toContain("exists");
    expect(second).toContain("selected is not false");
    expect(second).toContain("data->'previa' is null");
  });

  it("SQL mirror of `opcoesDoPreparo` (doc 163, B): without the key, the preview does NOT enter; website verification, yes", async () => {
    const { pool, sqls } = build({ segundaConsulta: [ORG_B] });
    await tickProspecting(pool as never, {} as never);
    const second = sqls[1]!;

    expect(second).toContain("coalesce(pc.search->>'gerar_previa','false') = 'true'");
    expect(second).not.toContain("coalesce(pc.search->>'gerar_previa','true')");

    expect(second).toContain("coalesce(pc.search->>'avaliar_site','true') <> 'false'");
  });

  it("joins the two lists without duplication: the same organization is prepared once", async () => {
    const { pool, ordem: order } = build({ segundaConsulta: [ORG, ORG_B] });
    await tickProspecting(pool as never, {} as never);
    expect(order.filter((x) => x === `preparo:${ORG}`)).toHaveLength(1);
    expect(order.filter((x) => x === `bloqueio:${ORG}`)).toHaveLength(1);
  });

  it("staging runs AFTER and OUTSIDE the organization block", async () => {
    const { pool, ordem: order } = build();
    await tickProspecting(pool as never, {} as never);
    const end = order.indexOf(`fim-bloqueio:${ORG}`);
    const preparation = order.indexOf(`preparo:${ORG}`);
    expect(end).toBeGreaterThanOrEqual(0);
    expect(preparation).toBeGreaterThan(end);
  });

  it("preparation never delays anyone's shipment: all blocked blocks run before preparation", async () => {
    const { pool, ordem: order } = build({ segundaConsulta: [ORG_B] });
    await tickProspecting(pool as never, {} as never);
    const lastLock = order.lastIndexOf(`fim-bloqueio:${ORG}`);
    const firstPreparation = order.findIndex((x) => x.startsWith("preparo:"));
    expect(lastLock).toBeLessThan(firstPreparation);
  });

  it("receives the remainder of the deadline, a maximum of 100 s per organization, and a requestId", async () => {
    const { pool } = build();
    const before = Date.now();
    await tickProspecting(pool as never, {} as never);
    const [, , org, requestId, deadline] = mocks.preparo.mock.calls[0]!;
    expect(org).toBe(ORG);
    expect(typeof requestId).toBe("string");
    expect(deadline).toBeGreaterThan(before);
    expect(deadline).toBeLessThanOrEqual(Date.now() + 100_000);
  });

  it("Failure to prepare does not prevent shipping or other organizations", async () => {
    const { pool, ordem: order } = build({ segundaConsulta: [ORG_B], preparoFalhaEm: ORG });
    mocks.send.mockResolvedValue({ status: "sent" });
    await expect(tickProspecting(pool as never, {} as never)).resolves.toBeDefined();
    expect(mocks.send).toHaveBeenCalledTimes(1);
    expect(order).toContain(`preparo:${ORG_B}`);
  });

  it("failure of the SECOND consultation does not knock down the round of organizations already running", async () => {
    const { pool, ordem: order } = build();
    const original = pool.query.getMockImplementation()!;
    pool.query.mockImplementation(async (sql: string) => {
      if (sql.includes("'draft'")) throw new Error("consulta caiu");
      return original(sql);
    });
    await expect(tickProspecting(pool as never, {} as never)).resolves.toBeDefined();
    expect(order).toContain(`bloqueio:${ORG}`);
    expect(order).toContain(`preparo:${ORG}`);
  });

  it("confer_whatsapp module turned off: WhatsApp branch receives empty list; switched on, the channels capable", async () => {
    const paramsOfSecond = (pool: { query: { mock: { calls: unknown[][] } } }) =>
      pool.query.mock.calls.find((c) => String(c[0]).includes("'draft'"))?.[1] as unknown[] | undefined;
    const disabled = build({ segundaConsulta: [ORG_B] });
    await tickProspecting(disabled.pool as never, {} as never);
    expect(paramsOfSecond(disabled.pool)).toEqual([[]]);

    const enabled = build({ segundaConsulta: [ORG_B] });
    const admin = {
      from: (table: string) => ({
        select: () => ({
          in: (cLocal: string, keys: string[]) =>
            table === "platform_config"
              ? Promise.resolve({
                  data: keys.includes("MODULO_CONFERIR_WHATSAPP")
                    ? [{ chave: "MODULO_CONFERIR_WHATSAPP", valor: "ligado" }]
                    : [],
                  error: null,
                })
              : { eq: async () => ({ data: [], error: null }) },
        }),
      }),
    };
    await tickProspecting(enabled.pool as never, admin as never);
    const [channels] = paramsOfSecond(enabled.pool) as [string[]];
    expect(channels.length).toBeGreaterThan(0);
  });
});
