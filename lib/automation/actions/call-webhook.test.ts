import { createHmac } from "node:crypto";
import { createServer, type Server } from "node:http";
import { describe, it, expect, afterEach } from "vitest";
import {
  assinaturaComCarimbo,
  executeCallWebhook,
  idDaEntrega,
  tentativasRegistradas,
  uuidV5,
} from "@/lib/automation/actions/call-webhook";
import type { ActionCtx } from "@/lib/automation/types";

function baseCtx(overrides: Partial<ActionCtx["event"]> = {}): ActionCtx {
  return {
    admin: {} as ActionCtx["admin"],
    organizationId: "org-1",
    ruleId: "rule-1",
  ruleName: "Automação de teste",
    requestId: "req-1",
    event: {
      id: "evt-1",
      organization_id: "org-1",
      event_type: "lead.created",
      entity_kind: "crm_lead",
      entity_id: "lead-1",
      payload: { foo: "bar" },
      metadata: {},
      consumed_by: [],
      attempts: 0,
      ...overrides,
    },
    context: { lead: { id: "lead-1", title: "Fulano" } },
  };
}

async function listen(server: Server): Promise<{ port: number; close: () => Promise<void> }> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return {
    port,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

describe("executeCallWebhook", () => {
  let server: Server | undefined;

  afterEach(async () => {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = undefined;
    }
  });

  it("success: sends the correct envelope without a signature or organization_id", async () => {
    let received: { headers: Record<string, string | string[] | undefined>; body: string } | undefined;
    server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        received = { headers: req.headers, body: Buffer.concat(chunks).toString("utf8") };
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
      });
    });
    const { port, close } = await listen(server);

    const result = await executeCallWebhook(
      baseCtx(),
      { url: `http://127.0.0.1:${port}/hook` },
      { skipUrlCheck: true },
    );

    expect(result.status).toBe("success");
    expect(result.detail?.response_status).toBe(200);
    expect(received).toBeDefined();
    expect(received!.headers["x-deskcomm-event"]).toBe("lead.created");
    expect(received!.headers["x-deskcomm-signature"]).toBeUndefined();

    expect(received!.headers["x-webhook-signature"]).toBeUndefined();
    expect(received!.headers["x-webhook-delivery"]).toBe(idDaEntrega("evt-1", "rule-1", 0, []));
    expect(received!.headers["x-webhook-attempt"]).toBe("1");
    expect(received!.headers["x-webhook-timestamp"]).toMatch(/^\d{10}$/);

    const parsedBody = JSON.parse(received!.body);
    expect(parsedBody.event).toBe("lead.created");
    expect(typeof parsedBody.occurred_at).toBe("string");
    expect(parsedBody.data).toEqual({ foo: "bar", lead: { id: "lead-1", title: "Fulano" } });
    expect(parsedBody.organization_id).toBeUndefined();
    expect(JSON.stringify(parsedBody)).not.toContain("org-1");

    await close();
  });

  it("the webhook envelope includes won_reason with public lead fields", async () => {
    let body = "";
    server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        body = Buffer.concat(chunks).toString("utf8");
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
      });
    });
    const { port, close } = await listen(server);

    const ctx = baseCtx();
    ctx.context = {
      lead: {
        id: "lead-1",
        title: "Fulano",
        status: "won",
        won_reason: "Renovação anual",
        organization_id: "org-1",
        consent: "NAO_PODE_SAIR",
      },
    };

    const result = await executeCallWebhook(
      ctx,
      { url: `http://127.0.0.1:${port}/hook` },
      { skipUrlCheck: true },
    );

    expect(result.status).toBe("success");
    const parsed = JSON.parse(body) as { data: { lead?: Record<string, unknown> } };
    expect(parsed.data.lead?.won_reason).toBe("Renovação anual");

    expect(body).not.toContain("org-1");
    expect(body).not.toContain("NAO_PODE_SAIR");

    await close();
  });

  it("with a secret: HMAC-sha256 signature header for the body", async () => {
    let received: { headers: Record<string, string | string[] | undefined>; body: string } | undefined;
    server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        received = { headers: req.headers, body: Buffer.concat(chunks).toString("utf8") };
        res.writeHead(200);
        res.end("ok");
      });
    });
    const { port, close } = await listen(server);

    const result = await executeCallWebhook(
      baseCtx(),
      { url: `http://127.0.0.1:${port}/hook`, secret: "s3cr3t" },
      { skipUrlCheck: true },
    );

    expect(result.status).toBe("success");
    const expectedSig = createHmac("sha256", "s3cr3t").update(received!.body).digest("hex");
    expect(received!.headers["x-deskcomm-signature"]).toBe(expectedSig);

    await close();
  });

  it("persistent 500: 3 attempts, returns failed with response_status", async () => {
    let hits = 0;
    server = createServer((req, res) => {
      hits += 1;
      req.resume();
      req.on("end", () => {
        res.writeHead(500);
        res.end("nope");
      });
    });
    const { port, close } = await listen(server);

    const result = await executeCallWebhook(
      baseCtx(),
      { url: `http://127.0.0.1:${port}/hook` },
      { skipUrlCheck: true, retryDelaysMs: [1, 1] },
    );

    expect(hits).toBe(3);
    expect(result.status).toBe("failed");
    expect(result.detail?.response_status).toBe(500);

    await close();
  }, 15_000);

  it("failure then success: 500 first, 200 second — success with attempt=2", async () => {
    let hits = 0;
    server = createServer((req, res) => {
      hits += 1;
      const status = hits === 1 ? 500 : 200;
      req.resume();
      req.on("end", () => {
        res.writeHead(status);
        res.end("body");
      });
    });
    const { port, close } = await listen(server);

    const result = await executeCallWebhook(
      baseCtx(),
      { url: `http://127.0.0.1:${port}/hook` },
      { skipUrlCheck: true, retryDelaysMs: [1, 1] },
    );

    expect(hits).toBe(2);
    expect(result.status).toBe("success");
    expect(result.detail?.attempt).toBe(2);

    await close();
  }, 15_000);

  it("unsafe URL without skipUrlCheck: failed with unsafe_url", async () => {
    const result = await executeCallWebhook(baseCtx(), { url: "https://127.0.0.1:9/x" });
    expect(result.status).toBe("failed");
    expect(result.error).toMatch(/^unsafe_url/);
  });

  it("envelope projects public lead/contact data without leaking internal database columns", async () => {
    let received: { body: string } | undefined;
    server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        received = { body: Buffer.concat(chunks).toString("utf8") };
        res.writeHead(200);
        res.end("ok");
      });
    });
    const { port, close } = await listen(server);

    const fullLeadRow = {
      id: "lead-1",
      organization_id: "org-secret-1",
      title: "Pedido #42",
      status: "open",
      pipeline_id: "pipe-1",
      stage_id: "stage-1",
      value_cents: 5000,
      currency: "BRL",
      tags: ["vip"],
      custom_fields: { foo: "bar" },
      source: "whatsapp",
      created_at: "2026-01-01T00:00:00Z",
      owner_user_id: "user-secret-1",
      is_archived: false,
      source_metadata: { ip: "10.0.0.1" },
    };
    const fullContactRow = {
      id: "contact-1",
      organization_id: "org-secret-1",
      name: "Fulano da Silva",
      display_name: "Fulano",
      email: "fulano@example.com",
      phone_number: "+5511999999999",
      tags: ["lead"],
      created_at: "2026-01-01T00:00:00Z",
      cpf_hash: "cpf-secret-hash",
      consent: { marketing: true },
      source_metadata: { referrer: "ads" },
      is_blocked: false,
    };

    const ctx = baseCtx();
    ctx.context = { lead: fullLeadRow, contact: fullContactRow };

    const result = await executeCallWebhook(
      ctx,
      { url: `http://127.0.0.1:${port}/hook` },
      { skipUrlCheck: true },
    );

    expect(result.status).toBe("success");
    const rawBody = received!.body;
    const parsed = JSON.parse(rawBody);

    expect(parsed.data.lead).toEqual({
      id: "lead-1",
      title: "Pedido #42",
      status: "open",
      pipeline_id: "pipe-1",
      stage_id: "stage-1",
      value_cents: 5000,
      currency: "BRL",
      tags: ["vip"],
      custom_fields: { foo: "bar" },
      source: "whatsapp",
      created_at: "2026-01-01T00:00:00Z",
    });
    expect(parsed.data.contact).toEqual({
      id: "contact-1",
      name: "Fulano da Silva",
      display_name: "Fulano",
      email: "fulano@example.com",
      phone_number: "+5511999999999",
      tags: ["lead"],
      created_at: "2026-01-01T00:00:00Z",
    });

    for (const forbidden of [
      "organization_id",
      "org-secret-1",
      "cpf_hash",
      "cpf-secret-hash",
      "owner_user_id",
      "user-secret-1",
      "source_metadata",
      "is_archived",
      "is_blocked",
      "consent",
    ]) {
      expect(rawBody).not.toContain(forbidden);
    }

    await close();
  });

  it("SSRF redirect: does not follow 302, fails with redirect_not_followed and never hits the target", async () => {
    let targetHits = 0;
    const target = createServer((req, res) => {
      targetHits += 1;
      req.resume();
      req.on("end", () => {
        res.writeHead(200);
        res.end("should never be hit");
      });
    });
    const { port: targetPort, close: closeTarget } = await listen(target);

    server = createServer((req, res) => {
      req.resume();
      req.on("end", () => {
        res.writeHead(302, { Location: `http://127.0.0.1:${targetPort}/internal` });
        res.end();
      });
    });
    const { port, close } = await listen(server);

    const result = await executeCallWebhook(
      baseCtx(),
      { url: `http://127.0.0.1:${port}/hook` },
      { skipUrlCheck: true, retryDelaysMs: [1, 1] },
    );

    expect(result.status).toBe("failed");
    expect(result.error).toContain("redirect_not_followed");
    expect(targetHits).toBe(0);

    await close();
    await closeTarget();
  }, 15_000);


  const OWNER = "99999999-0000-4000-8000-000000000099";
  const APPOINTMENT = {
    appointment_id: "fff00000-0000-4000-8000-00000000000f",
    inicio: "2026-09-02T13:00:00.000Z",
    fim: "2026-09-02T13:30:00.000Z",
    situacao: "confirmed",
  };

  function ctxOfAppointment(): ActionCtx {
    return {
      ...baseCtx({
        event_type: "appointment.created",
        entity_kind: "calendar_appointment",
        entity_id: APPOINTMENT.appointment_id,
        payload: { ...APPOINTMENT },
      }),
      context: { appointment: { id: APPOINTMENT.appointment_id, owner_user_id: OWNER } },
    };
  }

  async function bodyReceived(
    ctx: ActionCtx,
    config: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    let body = "";
    server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        body = Buffer.concat(chunks).toString("utf8");
        res.writeHead(200);
        res.end("ok");
      });
    });
    const { port, close } = await listen(server);
    const result = await executeCallWebhook(ctx, { url: `http://127.0.0.1:${port}/hook`, ...config }, {
      skipUrlCheck: true,
    });
    await close();
    expect(result.status).toBe("success");
    return JSON.parse(body).data as Record<string, unknown>;
  }

  it("without include_owner, the assignee is absent from the body (#1612)", async () => {
    const data = await bodyReceived(ctxOfAppointment(), {});


    expect(data.inicio).toBe(APPOINTMENT.inicio);
    expect(data.situacao).toBe("confirmed");
    expect(data).not.toHaveProperty("owner");
    expect(data).not.toHaveProperty("owner_user_id");
  });

  it("with include_owner: true, the assignee appears through explicit opt-in", async () => {
    const data = await bodyReceived(ctxOfAppointment(), { include_owner: true });

    expect(data.inicio).toBe(APPOINTMENT.inicio);
    expect(data.owner).toEqual({ id: OWNER });
  });

  it("include_owner: only exposes assignee names for members of the rule's organization", async () => {
    function adminWith(members: string[]): ActionCtx["admin"] {
      return {
        rpc: async (_fn: string, args: { p_org: string; p_ids: string[] }) => ({
          data:
            args.p_org === "org-1"
              ? args.p_ids
                  .filter((id) => members.includes(id))
                  .map((user_id) => ({ user_id, full_name: "Ana", email: null }))
              : [],
          error: null,
        }),
      } as unknown as ActionCtx["admin"];
    }

    const member = { ...ctxOfAppointment(), admin: adminWith([OWNER]) };
    expect((await bodyReceived(member, { include_owner: true })).owner).toEqual({
      id: OWNER,
      name: "Ana",
    });

    const ofOutside = { ...ctxOfAppointment(), admin: adminWith([]) };
    expect((await bodyReceived(ofOutside, { include_owner: true })).owner).toEqual({ id: OWNER });
  });

  it("address and link come from the CURRENT appointment row, not the event", async () => {
    const ctx = ctxOfAppointment();
    ctx.context = {
      appointment: {
        id: APPOINTMENT.appointment_id,
        location_kind: "google_meet",
        location_details: "Sala 2",
        meeting_state: "ready",
        meeting_url: "https://meet.google.com/abc-defg-hij",
      },
    };

    const data = await bodyReceived(ctx, {});

    expect(data.local).toEqual({ tipo: "google_meet", descricao: "Sala 2" });
    expect(data.meeting_url).toBe("https://meet.google.com/abc-defg-hij");
  });

  it("anonymized appointment or cancelled Meet: cleared database data is not exposed", async () => {
    const ctx = ctxOfAppointment();
    ctx.context = {
      appointment: {
        id: APPOINTMENT.appointment_id,
        location_kind: "google_meet",
        location_details: null,
        meeting_state: "cancelled",
        meeting_url: "https://meet.google.com/abc-defg-hij",
      },
    };

    const data = await bodyReceived(ctx, {});

    expect(data.local).toEqual({ tipo: "google_meet", descricao: null });
    expect(data).not.toHaveProperty("meeting_url");
  });

  it("include_owner on an appointment WITHOUT an owner: does not create an empty null key", async () => {
    const ctx = ctxOfAppointment();
    ctx.context = { appointment: { id: APPOINTMENT.appointment_id, owner_user_id: null } };

    const data = await bodyReceived(ctx, { include_owner: true });

    expect(data).not.toHaveProperty("owner");
  });
});

const VECTOR = {
  segredo: "segredo-de-exemplo-nao-use-em-producao",
  carimbo: 1767225600,
  eventId: "0f8fad5b-d9cb-469f-a165-70867728950e",
  ruleId: "7c9e6679-7425-40de-944b-e07fc1f90ae7",
  indiceDaAcao: 1,

  acoes: [
    { type: "add_tag", config: { tag: "novo" } },
    {
      type: "call_webhook",
      config: { url: "https://exemplo.test/webhook", secret: "segredo-de-exemplo-nao-use-em-producao" },
    },
  ],
  entrega: "209f529f-3a34-5ccb-9486-5e20cd48fb45",
  corpo:
    '{"event":"lead.created","occurred_at":"2026-01-01T00:00:00.000Z","happened_at":"2025-12-31T21:00:00.000Z","delivery_id":"209f529f-3a34-5ccb-9486-5e20cd48fb45","data":{"lead":{"id":"lead-1"}}}',
  v1: "bccb00c040649c7e2618d9cd4a3bc79ade96d5dd939c0fb11f26064c538e57a5",
  legada: "6aa08c69080a291fadcdd6913d78e79dbd2705a95b3cf87c8a0018491a1a8dab",
} as const;

type Received = { headers: Record<string, string | string[] | undefined>; body: string };


async function receiver(statusByCall: number[]): Promise<{
  url: string;
  recebidas: Received[];
  close: () => Promise<void>;
}> {
  const receivedLocal: Received[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      receivedLocal.push({ headers: req.headers, body: Buffer.concat(chunks).toString("utf8") });
      res.writeHead(statusByCall[receivedLocal.length - 1] ?? 200);
      res.end("ok");
    });
  });
  const { port, close } = await listen(server);
  return { url: `http://127.0.0.1:${port}/hook`, recebidas: receivedLocal, close };
}

function header(r: Received, name: string): string {
  const value = r.headers[name];
  if (typeof value !== "string") throw new Error(`cabeçalho ${name} ausente`);
  return value;
}


function checkV2(r: Received, secret: string): void {
  const signature = header(r, "x-webhook-signature");
  const parts = Object.fromEntries(signature.split(",").map((p) => p.split("=") as [string, string]));
  expect(parts.t).toBe(header(r, "x-webhook-timestamp"));
  const expected = createHmac("sha256", secret)
    .update(`${parts.t}.${header(r, "x-webhook-delivery")}.${r.body}`)
    .digest("hex");
  expect(parts.v1).toBe(expected);
}

describe("outbound webhook — identified delivery and timestamped signature (#1529)", () => {
  it("fixed vector: v1 = HMAC(secret, \"<t>.<delivery>.<body>\")", () => {
    expect(assinaturaComCarimbo(VECTOR.segredo, VECTOR.carimbo, VECTOR.entrega, VECTOR.corpo)).toBe(
      `t=${VECTOR.carimbo},v1=${VECTOR.v1}`,
    );

    expect(createHmac("sha256", VECTOR.segredo).update(VECTOR.corpo).digest("hex")).toBe(VECTOR.legada);
  });

  it("UUID v5 matches RFC 9562 (A.4) and Python documentation vectors", () => {
    const NAMESPACE_DNS = "6ba7b810-9dad-11d1-80b4-00c04fd430c8";
    expect(uuidV5("www.example.com", NAMESPACE_DNS)).toBe("2ed6657d-e927-568b-95e1-2665a8aea6a2");
    expect(uuidV5("python.org", NAMESPACE_DNS)).toBe("886313e1-3b8a-5372-9b90-0c9aee199e5d");
  });

  it("delivery ID vector: event + rule + action position + action list", () => {
    expect(idDaEntrega(VECTOR.eventId, VECTOR.ruleId, VECTOR.indiceDaAcao, VECTOR.acoes)).toBe(VECTOR.entrega);

    expect(idDaEntrega(VECTOR.eventId, VECTOR.ruleId, 0, VECTOR.acoes)).not.toBe(VECTOR.entrega);
  });

  it("changing only the secret or config key order preserves the ID", () => {
    const [tag, webhook] = VECTOR.acoes;
    const otherSecret = [tag, { type: "call_webhook", config: { secret_enc: "cifrado", url: webhook.config.url } }];
    expect(idDaEntrega(VECTOR.eventId, VECTOR.ruleId, 1, otherSecret)).toBe(VECTOR.entrega);
  });

  it("action removed before retry: inheriting its position does NOT inherit its ID", () => {
    const a = { type: "call_webhook", config: { url: "https://x.test/hook", include_owner: true } };
    const b = { type: "call_webhook", config: { url: "https://x.test/hook" } };
    const idOfA = idDaEntrega(VECTOR.eventId, VECTOR.ruleId, 0, [a, b]);
    const idOfB = idDaEntrega(VECTOR.eventId, VECTOR.ruleId, 1, [a, b]);
    const bAlone = idDaEntrega(VECTOR.eventId, VECTOR.ruleId, 0, [b]);
    expect(bAlone).not.toBe(idOfA);

    expect(idDaEntrega(VECTOR.eventId, VECTOR.ruleId, 0, [b])).not.toBe(idDaEntrega(VECTOR.eventId, VECTOR.ruleId, 0, [b, b]));

    expect(idDaEntrega(VECTOR.eventId, VECTOR.ruleId, 1, [a, b])).toBe(idOfB);
  });

  it("every delivery with a secret includes all four new headers AND the legacy one", async () => {
    const r = await receiver([200]);
    const ctx = baseCtx({ id: VECTOR.eventId });
    ctx.ruleId = VECTOR.ruleId;
    ctx.actionIndex = VECTOR.indiceDaAcao;
    ctx.ruleActions = VECTOR.acoes;

    const before = Math.floor(Date.now() / 1000);
    const result = await executeCallWebhook(ctx, { url: r.url, secret: VECTOR.segredo }, { skipUrlCheck: true });
    const after = Math.floor(Date.now() / 1000);
    await r.close();

    expect(result.status).toBe("success");
    expect(result.detail).toMatchObject({ attempt: 1, delivery_id: VECTOR.entrega });
    const [receivedLocal1] = r.recebidas;
    if (!receivedLocal1) throw new Error("nada chegou");
    expect(header(receivedLocal1, "x-webhook-delivery")).toBe(VECTOR.entrega);
    expect(header(receivedLocal1, "x-webhook-attempt")).toBe("1");
    const timestamp = Number(header(receivedLocal1, "x-webhook-timestamp"));
    expect(timestamp).toBeGreaterThanOrEqual(before);
    expect(timestamp).toBeLessThanOrEqual(after);
    checkV2(receivedLocal1, VECTOR.segredo);
    expect(header(receivedLocal1, "x-deskcomm-signature")).toBe(
      createHmac("sha256", VECTOR.segredo).update(receivedLocal1.body).digest("hex"),
    );

    expect(JSON.parse(receivedLocal1.body).delivery_id).toBe(VECTOR.entrega);
  });

  it("three attempts for one delivery: same Delivery and Attempt 1, 2, 3", async () => {
    const r = await receiver([500, 503, 500]);
    const result = await executeCallWebhook(
      baseCtx(),
      { url: r.url, secret: "s3cr3t" },
      { skipUrlCheck: true, retryDelaysMs: [1, 1] },
    );
    await r.close();

    expect(result.status).toBe("failed");
    expect(result.detail).toMatchObject({ attempts: 3, attempt: 3, delivery_id: idDaEntrega("evt-1", "rule-1", 0, []) });
    expect(r.recebidas).toHaveLength(3);
    const deliveries = new Set(r.recebidas.map((x) => header(x, "x-webhook-delivery")));
    expect([...deliveries]).toEqual([idDaEntrega("evt-1", "rule-1", 0, [])]);
    expect(r.recebidas.map((x) => header(x, "x-webhook-attempt"))).toEqual(["1", "2", "3"]);

    expect(new Set(r.recebidas.map((x) => x.body)).size).toBe(1);
    for (const receivedLocal1 of r.recebidas) checkV2(receivedLocal1, "s3cr3t");
  }, 15_000);

  it("executor retry: primeiraTentativa 4 keeps Delivery and sends Attempt 4", async () => {
    const r = await receiver([200]);
    const result = await executeCallWebhook(
      baseCtx(),
      { url: r.url },
      { skipUrlCheck: true, primeiraTentativa: 4 },
    );
    await r.close();

    expect(result.detail).toMatchObject({ attempt: 4, delivery_id: idDaEntrega("evt-1", "rule-1", 0, []) });
    const [receivedLocal1] = r.recebidas;
    if (!receivedLocal1) throw new Error("nada chegou");
    expect(header(receivedLocal1, "x-webhook-delivery")).toBe(idDaEntrega("evt-1", "rule-1", 0, []));
    expect(header(receivedLocal1, "x-webhook-attempt")).toBe("4");
  });



  it("delayed send: occurred_at is send time, happened_at is event.created_at", async () => {
    const r = await receiver([200, 200]);
    const before = Date.now();
    await executeCallWebhook(
      baseCtx({ created_at: "2026-01-01T00:00:00.000Z" }),
      { url: r.url },
      { skipUrlCheck: true },
    );

    await executeCallWebhook(
      baseCtx({ created_at: "2026-03-04T05:06:07.123456+00:00" }),
      { url: r.url },
      { skipUrlCheck: true },
    );
    const after = Date.now();
    await r.close();

    const bodies = r.recebidas.map((x) => JSON.parse(x.body) as { occurred_at: string; happened_at: string });
    expect(bodies.map((c) => c.happened_at)).toEqual(["2026-01-01T00:00:00.000Z", "2026-03-04T05:06:07.123Z"]);
    for (const bodyLocal of bodies) {
      expect(bodyLocal.occurred_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
      const sentAt = Date.parse(bodyLocal.occurred_at);
      expect(sentAt).toBeGreaterThanOrEqual(before);
      expect(sentAt).toBeLessThanOrEqual(after);
    }
  });

  it("missing or invalid created_at: happened_at falls back to send time", async () => {
    const r = await receiver([200, 200]);
    const before = Date.now();
    await executeCallWebhook(baseCtx(), { url: r.url }, { skipUrlCheck: true });
    await executeCallWebhook(baseCtx({ created_at: "não é data" }), { url: r.url }, { skipUrlCheck: true });
    const after = Date.now();
    await r.close();

    for (const receivedLocal1 of r.recebidas) {
      const when = Date.parse((JSON.parse(receivedLocal1.body) as { happened_at: string }).happened_at);
      expect(when).toBeGreaterThanOrEqual(before);
      expect(when).toBeLessThanOrEqual(after);
    }
  });

  it("tentativasRegistradas: only the requested delivery, including legacy results but not other actions", () => {
    const delivery = idDaEntrega("evt-1", "rule-1", 1, []);
    const other = idDaEntrega("evt-1", "rule-1", 2, []);
    expect(tentativasRegistradas([], delivery)).toBe(0);
    expect(
      tentativasRegistradas(
        [
          { actions_result: [{ type: "call_webhook", status: "success", detail: { attempt: 2, delivery_id: delivery } }] },
          { actions_result: [{ type: "call_webhook", status: "success", detail: { attempt: 9, delivery_id: other } }] },
          { actions_result: [{ type: "add_tag", status: "success", detail: { attempt: 7 } }] },
        ],
        delivery,
      ),
    ).toBe(2);

    expect(
      tentativasRegistradas(
        [{ actions_result: [{ type: "call_webhook", status: "failed", detail: { response_status: 500, attempts: 3 } }] }],
        delivery,
      ),
    ).toBe(3);

    expect(tentativasRegistradas([{ actions_result: null }, { actions_result: ["x", 1] }], delivery)).toBe(0);
  });
});
