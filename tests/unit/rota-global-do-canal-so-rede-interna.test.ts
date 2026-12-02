import { beforeEach, describe, expect, it, vi } from "vitest";

let customersCreated = 0;
const archived: Record<string, unknown>[] = [];

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    customersCreated += 1;
    return {
      from: () => ({
        insert: (row: Record<string, unknown>) => {
          archived.push(row);
          return { select: () => ({ maybeSingle: async () => ({ data: { id: "log-1" }, error: null }) }) };
        },
        update: () => ({ eq: async () => ({ error: null }) }),
      }),
      rpc: async () => ({ data: "segredo-decifrado-longo", error: null }),
    };
  },
}));

vi.mock("@/lib/channels/archived", () => ({
  ARCHIVED_AT: "archived_at",
  queryTolerantToMissingArchived: async () => ({
    data: {
      id: "sess-1",
      organization_id: "org-1",
      waha_session_name: "default",
      webhook_secret_encrypted: "\\x00",
      status: "WORKING",
      is_warmup_complete: true,
      warmup_started_at: null,
    },
    error: null,
  }),
}));

vi.mock("@/lib/audit", () => ({ audit: async () => undefined }));

vi.mock("@/lib/waha/webhook-auth", () => ({
  authenticateWahaWebhook: () => ({ ok: true, signatureVerified: true }),
}));

vi.mock("@/lib/waha/ingest", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  dispatchWahaEvent: async () => undefined,
}));

import { POST as postGlobal } from "@/app/api/v1/webhooks/waha/route";
import { POST as postPorToken } from "@/app/api/v1/webhooks/waha/[token]/route";
import { chegouPelaBorda } from "@/lib/http/ip-do-cliente";
import { limparMemoriaDeSessoes } from "@/lib/waha/sessao-do-webhook";

const EVENT = {
  event: "message",
  session: "default",
  payload: { id: "wamid.REDE", from: "5531988887777@c.us", body: "oi" },
};

const order = (headers: Record<string, string>) =>
  ({
    text: async () => JSON.stringify(EVENT),
    headers: new Headers({ "x-webhook-hmac": "sha512=abc", ...headers }),
  }) as never;


const INTERNAL = { "x-forwarded-for": "10.0.4.3", "x-forwarded-proto": "http", "x-forwarded-port": "3000" };

const BY_BORDER: Record<string, Record<string, string>> = {
  "Caddy (x-forwarded-for público)": { "x-forwarded-for": "200.160.2.3", "x-forwarded-proto": "http" },
  "Caddy atrás do Docker (endereço privado, mas https)": { "x-forwarded-for": "172.18.0.1", "x-forwarded-proto": "https" },
  "Traefik (medido)": {
    "x-forwarded-for": "200.160.2.3",
    "x-forwarded-proto": "https",
    "x-forwarded-server": "coolify-proxy",
    "x-real-ip": "200.160.2.3",
  },
  "x-real-ip sozinho (Nginx Proxy Manager)": { "x-real-ip": "10.0.4.9" },
  "Nginx Proxy Manager com x-forwarded-for de dois saltos": {
    "x-forwarded-for": "10.0.4.3, 200.160.2.3",
    "x-real-ip": "200.160.2.3",
  },
  "x-forwarded-for com salto público no fim": { "x-forwarded-for": "10.0.4.3, 200.160.2.3" },
  forwarded: { forwarded: "for=200.160.2.3;proto=https" },
  "cf-connecting-ip": { "cf-connecting-ip": "200.160.2.3" },
  "x-forwarded-for que não é endereço": { "x-forwarded-for": "desconhecido" },
};

beforeEach(() => {
  limparMemoriaDeSessoes();
  customersCreated = 0;
  archived.length = 0;
});

describe("global route: what crossed the public edge receives 404 without touching the bank", () => {
  for (const [name, headers] of Object.entries(BY_BORDER)) {
    it(name, async () => {
      const response = await postGlobal(order(headers));

      expect(response.status).toBe(404);
      expect(customersCreated, "a recusa tocou o banco").toBe(0);
      expect(archived).toHaveLength(0);
    });
  }
});

describe("global route: the internal network follows today's flow", () => {
  it.each([
    ["como o Next entrega a chamada do WAHA (medido)", INTERNAL],
    ["IPv4 dentro de IPv6", { "x-forwarded-for": "::ffff:172.18.0.5", "x-forwarded-proto": "http" }],
    ["loopback", { "x-forwarded-for": "127.0.0.1" }],
    ["sem cabeçalho de encaminhamento nenhum", {}],
  ])("%s", async (nameLocal, headers) => {
    const response = await postGlobal(order(headers));

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { accepted: true } });
    expect(archived).toHaveLength(1);
  });
});

describe("the token route is public on purpose and does not change", () => {
  it("arriving at the edge (Traefik measured), it meets", async () => {
    const response = await postPorToken(order(BY_BORDER["Traefik (medido)"]!), {
      params: Promise.resolve({ token: "token-da-rota-de-producao-0001" }),
    });

    expect(response.status).toBe(200);
    expect(archived).toHaveLength(1);
  });
});

describe("arrivedPelaBorda — the ruler alone", () => {
  it("all edge cases are edge and internal ones are not", () => {
    for (const headers of Object.values(BY_BORDER)) {
      expect(chegouPelaBorda(new Headers(headers)), JSON.stringify(headers)).toBe(true);
    }
    expect(chegouPelaBorda(new Headers(INTERNAL))).toBe(false);
    expect(chegouPelaBorda(new Headers())).toBe(false);
  });
});
