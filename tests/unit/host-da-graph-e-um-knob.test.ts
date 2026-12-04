// @vitest-environment node
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { HOST_PADRAO_DA_GRAPH, graphBaseUrl, hostAceito, graphHost } from "@/lib/channels/meta/graph-base";
import {
  HOST_PADRAO_DA_GRAPH_DE_ANUNCIO,
  baseDaGraphDeAnuncio,
  hostDaGraphDeAnuncio,
} from "@/lib/plataformas-de-anuncio/meta/graph-base";

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const row = table === "channel_sessions"
        ? {
            meta_phone_number_id: "1103328999528818",
            meta_token_encrypted: "\\xprova",
          }
        : [];
      const target: Record<string, unknown> = {
        maybeSingle: async () => ({ data: row, error: null }),
        limit: async () => ({ data: row, error: null }),
        upsert: async () => ({ data: null, error: null }),
        update: async () => ({ data: null, error: null }),
      };
      target.select = () => target;
      target.eq = () => target;
      target.is = () => target;
      target.order = () => target;
      return target;
    },
    rpc: async (name: string) =>
      name === "fn_decrypt_oauth"
        ? { data: "token-da-sessao", error: null }
        : { data: null, error: null },
  }),
}));

const NUMBER = "1103328999528818";
const WABA = "waba-de-prova";
const ORG = "00000000-0000-4000-8000-000000000817";


interface Arrival {
  metodo: string;
  caminho: string;
  busca: string;
  corpo: unknown;
  authorization: string | undefined;
}

let server: Server;
let base: string;
let chegadas: Arrival[] = [];
let responder: (arrival: Arrival, response: ServerResponse) => void;

beforeAll(async () => {
  server = createServer(async (req: IncomingMessage, response: ServerResponse) => {
    let bruto = "";
    for await (const piece of req) bruto += String(piece);
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    chegadas.push({
      metodo: req.method ?? "",
      caminho: url.pathname,
      busca: url.search,
      corpo: bruto ? JSON.parse(bruto) : null,
      authorization: req.headers.authorization,
    });
    responder(chegadas[chegadas.length - 1]!, response);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as AddressInfo;
  base = `http://127.0.0.1:${address.port}`;
});

afterAll(
  () => new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
);


function aceitando(body: unknown) {
  return (arrival: Arrival, response: ServerResponse) => {
    const thatThisPathQuer =
      arrival.caminho.includes("phone_numbers")
        ? { data: [{ id: NUMBER }] }
        : (body as Record<string, unknown>);
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify(thatThisPathQuer));
  };
}

beforeEach(() => {
  chegadas = [];
  responder = aceitando({ messages: [{ id: "wamid.REAL" }] });
  process.env.META_GRAPH_VERSION = "v19.0";
  process.env.META_GRAPH_BASE_URL = base;
  process.env.META_ADS_GRAPH_BASE_URL = base;
});

afterEach(() => {
  delete process.env.META_GRAPH_BASE_URL;
  delete process.env.META_ADS_GRAPH_BASE_URL;
  delete process.env.META_GRAPH_VERSION;
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("the knob resolves — the base assembled from it", () => {
  it("without the variable, the installation talks to the real Meta host", () => {
    delete process.env.META_GRAPH_BASE_URL;
    expect(graphHost()).toBe(HOST_PADRAO_DA_GRAPH);
    expect(graphBaseUrl()).toBe(`${HOST_PADRAO_DA_GRAPH}/v19.0`);
  });

  it("EMPTY falls on the real host — the promise written in `.env.example`", () => {


    process.env.META_GRAPH_BASE_URL = "";
    expect(graphHost()).toBe(HOST_PADRAO_DA_GRAPH);
  });

  it("only whitespace also falls on the real host", () => {
    process.env.META_GRAPH_BASE_URL = "   ";
    expect(graphHost()).toBe(HOST_PADRAO_DA_GRAPH);
  });

  it("real value wins, and the trailing bar is trimmed", () => {


    process.env.META_GRAPH_BASE_URL = `${base}/`;
    expect(graphHost()).toBe(base);
    expect(graphBaseUrl()).toBe(`${base}/v19.0`);
  });

  it("a path in the base is PRESERVED — receiver behind prefix (`/graph`) remains reachable", () => {
    process.env.META_GRAPH_BASE_URL = `${base}/graph`;
    expect(graphBaseUrl()).toBe(`${base}/graph/v19.0`);
  });
});

describe("the override gate is closed, and the refusal is OPEN", () => {

  function refusing(value: string): { host: string; avisos: unknown[][] } {
    const notice = vi.spyOn(console, "warn").mockImplementation(() => {});
    process.env.META_GRAPH_BASE_URL = value;
    const host = graphHost();
    return { host, avisos: notice.mock.calls };
  }

  it.each([
    ["caminho relativo", "/graph"],
    ["sem esquema", "127.0.0.1:8080"],
    ["esquema que não é web", "ftp://exemplo.test/graph"],
    ["arquivo local", "file:///etc/passwd"],
    ["javascript", "javascript:alert(1)"],
  ])("%s drops on real host", (nameLocal, value) => {
    const { host, avisos: notices } = refusing(value);
    expect(host).toBe(HOST_PADRAO_DA_GRAPH);


    expect(notices.length).toBe(1);
    expect(String(notices[0]![0])).toContain("META_GRAPH_BASE_URL");
    vi.restoreAllMocks();
  });

  it("query and fragment pasted into the env DO NOT enter the base", () => {


    expect(hostAceito("https://recetor.test/g?token=segredo")).toBe("https://recetor.test/g");
    expect(hostAceito("https://recetor.test/g#topo")).toBe("https://recetor.test/g");
  });

  it("loopback http is accepted — it is the local receiver that the screen test needs", () => {
    expect(hostAceito("http://127.0.0.1:8080")).toBe("http://127.0.0.1:8080");
    expect(hostAceito("http://localhost:8080")).toBe("http://localhost:8080");
  });
});

describe("rule 4: in production the OUTSIDE http goes down, the inside goes through", () => {
  function inProduction(value: string): { host: string; avisos: unknown[][] } {
    vi.stubEnv("NODE_ENV", "production");
    const notice = vi.spyOn(console, "warn").mockImplementation(() => {});
    process.env.META_GRAPH_BASE_URL = value;
    return { host: graphHost(), avisos: notice.mock.calls };
  }

  it("http to EXTERNAL host falls on the real host — it's the token that doesn't come out clear", () => {
    const { host, avisos: notices } = inProduction("http://receptor.exemplo.test:8080");
    expect(host).toBe(HOST_PADRAO_DA_GRAPH);


    expect(notices.length).toBe(1);
    expect(String(notices[0]![0])).toContain("META_GRAPH_BASE_URL");
    vi.restoreAllMocks();
  });

  it.each([
    ["loopback", "http://127.0.0.1:8080"],
    ["loopback em nome", "http://localhost:8080"],
    ["faixa privada", "http://192.168.0.9:8080"],
    ["nome de serviço sem ponto", "http://waha:3000"],
    ["IPv6 de loopback", "http://[::1]:8080"],
  ])("http to %s continues to be accepted — it is the local recipient of the test on screen", (nameLocal, value) => {
    const { host, avisos: notices } = inProduction(value);
    expect(host).toBe(value);
    expect(notices.length).toBe(0);
    vi.restoreAllMocks();
  });

  it("https for external host is still accepted — the rule is about the scheme, not the destination", () => {
    expect(hostAceito("https://receptor.exemplo.test")).toBe("https://receptor.exemplo.test");
  });

  it("the ad axis has the SAME rule, and its local receiver also passes", () => {
    vi.stubEnv("NODE_ENV", "production");
    const notice = vi.spyOn(console, "warn").mockImplementation(() => {});
    process.env.META_ADS_GRAPH_BASE_URL = "http://receptor.exemplo.test:8080";
    expect(hostDaGraphDeAnuncio()).toBe(HOST_PADRAO_DA_GRAPH_DE_ANUNCIO);
    expect(notice.mock.calls.length).toBe(1);
    process.env.META_ADS_GRAPH_BASE_URL = base;
    expect(hostDaGraphDeAnuncio()).toBe(base);
    vi.restoreAllMocks();
  });
});

describe("the announcement axis has YOUR knob, and it does not inherit the channel's", () => {
  it("empty on both = real Meta host on both", () => {
    delete process.env.META_GRAPH_BASE_URL;
    delete process.env.META_ADS_GRAPH_BASE_URL;
    expect(hostDaGraphDeAnuncio()).toBe(HOST_PADRAO_DA_GRAPH_DE_ANUNCIO);
    expect(graphHost()).toBe(HOST_PADRAO_DA_GRAPH);
  });

  it("pointing out the channel DOES NOT take the ad with it — and vice versa", () => {
    process.env.META_GRAPH_BASE_URL = base;
    delete process.env.META_ADS_GRAPH_BASE_URL;
    expect(graphBaseUrl()).toBe(`${base}/v19.0`);
    expect(baseDaGraphDeAnuncio()).toBe(`${HOST_PADRAO_DA_GRAPH_DE_ANUNCIO}/v22.0`);

    delete process.env.META_GRAPH_BASE_URL;
    process.env.META_ADS_GRAPH_BASE_URL = base;
    expect(graphBaseUrl()).toBe(`${HOST_PADRAO_DA_GRAPH}/v19.0`);
    expect(baseDaGraphDeAnuncio()).toBe(`${base}/v22.0`);
  });

  it("the ad axis uses the FIXED version of it, not the channel variable", () => {


    process.env.META_ADS_GRAPH_BASE_URL = base;
    expect(baseDaGraphDeAnuncio()).toBe(`${base}/v22.0`);
  });

  it("the ad gate is the same: bad value falls on the real host", () => {
    const notice = vi.spyOn(console, "warn").mockImplementation(() => {});
    process.env.META_ADS_GRAPH_BASE_URL = "nao-e-url";
    expect(hostDaGraphDeAnuncio()).toBe(HOST_PADRAO_DA_GRAPH_DE_ANUNCIO);
    expect(String(notice.mock.calls[0]![0])).toContain("META_ADS_GRAPH_BASE_URL");
    vi.restoreAllMocks();
  });
});

describe("VACUITY CONTROL — the receiver saw the request, some", () => {
  it("the seven paths of the channel and the two of the advertisement arrive at the receiver", async () => {


    const { registrarWebhookDoNumero: recordWebhookDoNumber, desfazerWebhookDoNumero: undoWebhookDoNumber } = await import(
      "@/lib/channels/meta/webhook-override"
    );
    const { validateMetaCredentials: validateGoalCredentials } = await import("@/lib/channels/meta/validate-credentials");
    const { sendTemplate } = await import("@/lib/channels/meta/send-template");
    const { getAdapter } = await import("@/lib/channels");
    const { transporteMeta: transportGoal } = await import("@/lib/plataformas-de-anuncio/meta/conversions");
    const { montarUrl: buildUrl } = await import("@/lib/plataformas-de-anuncio/meta/insights");



    responder = aceitando({ display_phone_number: "5541999999999", verified_name: "Channel" });
    const validation = await validateGoalCredentials({ phoneNumberId: NUMBER, token: "tok", wabaId: WABA });
    expect(validation.ok).toBe(true);


    responder = aceitando({ messages: [{ id: "wamid.REAL" }] });
    const adapter = getAdapter("meta_cloud");
    const sent = await adapter.send({
      organizationId: ORG,
      sessionRef: NUMBER,
      to: "5531999998888",
      kind: "text",
      body: "oi",
    });
    expect(sent).toEqual({ externalId: "wamid.REAL" });


    const template = await sendTemplate({
      phoneNumberId: NUMBER,
      token: "tok",
      graphVersion: "v19.0",
      to: "5531999998888",
      binding: {
        name: "boas_vindas",
        language: "pt_BR",
        contractHash: "h",
        values: {},
      },
      current: {
        name: "boas_vindas",
        language: "pt_BR",
        contractHash: "h",
        status: "APPROVED",
        components: [{ type: "BODY", text: "Olá" }],
      },
    });
    expect(template).toMatchObject({ sent: true });


    responder = aceitando({ success: true });
    const registered = await recordWebhookDoNumber({
      phoneNumberId: NUMBER,
      wabaId: WABA,
      token: "tok",
      callbackUrl: "https://painel.test/api/v1/webhooks/meta/abc",
      verifyToken: "verifica",
    });
    expect(registered.ok).toBe(true);
    const undone = await undoWebhookDoNumber({ phoneNumberId: NUMBER, token: "tok" });
    expect(undone.ok).toBe(true);


    responder = aceitando({ display_phone_number: "5541999999999", quality_rating: "GREEN" });
    const health = await adapter.checkHealth!({
      organizationId: ORG,
      sessionRef: NUMBER,
    });
    expect(health).toMatchObject({ reachable: true, status: "WORKING" });

    const { syncTemplates } = await import("@/lib/channels/meta/template-sync");
    responder = aceitando({ data: [] });
    const counts = await syncTemplates({
      organizationId: ORG,
      wabaId: WABA,
      token: "tok",
      graphVersion: "v19.0",
    });
    expect(counts.inserted + counts.updated + counts.unchanged).toBe(0);

    responder = aceitando({
      id: "987654321",
      url: "https://cdn-de-prova.example.test/attachments/987654321",
      mime_type: "audio/ogg",
    });
    const before = chegadas.length;
    await expect(
      adapter.fetchInboundMedia!({
        organizationId: ORG,
        sessionRef: "sessao-pn",
        url: "meta-media:987654321",
        hintMime: "audio/ogg",
      }),
    ).rejects.toThrow(/unexpected media host/);

    expect(chegadas.slice(before).some((c) => c.caminho === "/v19.0/987654321")).toBe(true);


    responder = aceitando({ events_received: 1 });
    const outcome = await transportGoal.enviar(
      {
        datasetId: "dataset-de-prova",
        accessToken: "token-de-anuncio",
        testEventCode: null,
      } as never,
      {
        organizationId: "org",
        leadId: "lead-1",
        evento: "Purchase",
        eventoId: "lead-1:Purchase",
        ocorridoEm: new Date(),
        cliqueDeOrigem: "clid-1",
        telefone: null,
        valorCentavos: 1000,
        moeda: "BRL",
      } as never,
    );
    expect(outcome).toEqual({ tipo: "ok" });


    const url = buildUrl("act_123/insights", { fields: "cpm" });
    expect(url.startsWith(`${base}/v22.0/act_123/insights`)).toBe(true);
    expect(new URL(url).searchParams.get("fields")).toBe("cpm");


    const inReceptor = chegadas.map((c) => `${c.metodo} ${c.caminho}${c.busca}`);

    expect(inReceptor.some((u) => u.startsWith(`GET /v19.0/${NUMBER}?fields=display_phone_number`))).toBe(true);
    expect(inReceptor.some((u) => u.startsWith(`GET /v19.0/${WABA}/phone_numbers`))).toBe(true);
    expect(inReceptor.some((u) => u.startsWith(`POST /v19.0/${NUMBER}/messages`))).toBe(true);
    expect(inReceptor.some((u) => u.startsWith(`POST /v19.0/${WABA}/subscribed_apps`))).toBe(true);
    expect(inReceptor.some((u) => u.startsWith(`GET /v19.0/${WABA}/message_templates`))).toBe(true);


    expect(inReceptor.some((u) => u === `GET /v19.0/${NUMBER}?fields=display_phone_number,quality_rating`)).toBe(true);
    expect(inReceptor.some((u) => u === "GET /v19.0/987654321")).toBe(true);

    expect(inReceptor.some((u) => u.startsWith("POST /v22.0/dataset-de-prova/events"))).toBe(true);



    for (const arrival of chegadas) {
      expect(arrival.busca).not.toContain("token=");
      expect(arrival.authorization).toMatch(/^Bearer /);
    }

    expect(inReceptor.length).toBeGreaterThanOrEqual(9);
  });
});
