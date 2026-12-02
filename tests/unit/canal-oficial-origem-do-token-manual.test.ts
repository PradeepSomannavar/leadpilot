import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { POST } from "@/app/api/v1/channels/official/route";

const ORG = "org-1";
const USER = "user-1";
const NUMBER = "111222333444555";
const WABA = "999888777666555";

type Row = Record<string, unknown>;

interface Call {
  tabela: string;
  op: "select" | "update" | "insert";
  patch: Row | null;
  colunas: string;
  filtros: Array<[string, unknown]>;
}


function database(opts: { recusaColunaDaOrigem?: boolean } = {}) {
  const calls: Call[] = [];

  function inValue(
    table: string,
    op: Call["op"],
    patch: Row | null,
    result: () => Promise<{ data: unknown; error: unknown }>,
  ) {
    const call: Call = { tabela: table, op, patch, colunas: "", filtros: [] };
    calls.push(call);
    const api = {
      select(columns?: string) {
        call.colunas = columns ?? "";
        return api;
      },
      eq(column: string, value: unknown) {
        call.filtros.push([column, value]);
        return api;
      },
      is(column: string, value: unknown) {
        call.filtros.push([column, value]);
        return api;
      },
      maybeSingle() {
        return result();
      },
      then<T>(ok: (v: unknown) => T, failure?: (e: unknown) => T) {
        return result().then(ok, failure);
      },
    };
    return api;
  }

  const client = {
    from(table: string) {
      return {
        select: (columns?: string) =>
          inValue(table, "select", null, async () => ({ data: null, error: null })).select(columns),
        insert: (patch: Row) =>
          inValue(table, "insert", patch, async () => ({
            data: { id: "sessao-nova", webhook_path_token: "tok-do-caminho" },
            error: null,
          })),
        update: (patch: Row) => {
          const isOrigin = Object.keys(patch).includes("meta_connection_origin");
          return inValue(table, "update", patch, async () =>
            isOrigin && opts.recusaColunaDaOrigem
              ? { data: null, error: { code: "42703", message: "column does not exist" } }
              : { data: null, error: null },
          );
        },
      };
    },
  };

  return { client, chamadas: calls };
}

let fake = database();

vi.mock("@/lib/auth/require-role", () => ({
  requireRole: vi.fn(async () => ({
    ok: true,
    org: { orgId: ORG },
    user: { id: USER, idioma: "pt-BR", is_platform_admin: false, support: false },
  })),
}));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn(() => fake.client) }));
vi.mock("@/lib/channels/meta/validate-credentials", () => ({
  validateMetaCredentials: vi.fn(async () => ({
    ok: true,
    displayPhoneNumber: "5511999998888",
    verifiedName: "Store",
    qualityRating: "GREEN",
  })),
}));
vi.mock("@/lib/webhooks/secrets", () => ({
  encryptWebhookSecret: vi.fn(async () => "cifrado"),
  decryptWebhookSecret: vi.fn(async () => null),
}));
vi.mock("@/lib/channels/meta/app", () => ({
  appDaMeta: vi.fn(async () => ({ appSecret: null, verifyToken: null })),
  appDaMetaDoAmbiente: vi.fn(() => ({ appSecret: null, verifyToken: null })),
}));
vi.mock("@/lib/channels/meta/webhook-da-sessao", () => ({
  registrarWebhookDaSessao: vi.fn(async () => null),
  COLUNAS_DO_DESFECHO_DO_WEBHOOK: "meta_webhook_override_uri",
}));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));


function order(body: Row): NextRequest {
  return new NextRequest("https://crm.exemplo.com/api/v1/channels/official", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://crm.exemplo.com" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  fake = database();
  vi.clearAllMocks();
});

describe("Connecting via the official tab records the origin of the TOKEN MANUAL", () => {
  it("writes token_manual even when body asks for embedded_signup", async () => {
    const res = await POST(
      order({
        phone_number_id: NUMBER,
        waba_id: WABA,
        token: "EAAG-token-de-usuario-de-sistema",
        origem: "embedded_signup",
      }),
    );
    const body = (await res.json()) as { data: { origem: { valor: string }; origemGravada: boolean } };

    expect(res.status).toBe(200);
    expect(body.data.origem.valor).toBe("token_manual");
    expect(body.data.origemGravada).toBe(true);

    const written = fake.chamadas.find(
      (c) => c.op === "update" && c.patch && "meta_connection_origin" in c.patch,
    );
    expect(written?.patch).toEqual({ meta_connection_origin: "token_manual" });
    expect(written?.filtros).toEqual([
      ["organization_id", ORG],
      ["id", "sessao-nova"],
    ]);
  });

  it("bank without the speaker does not undo the connection: it responds connected and says it did not record", async () => {
    fake = database({ recusaColunaDaOrigem: true });
    const res = await POST(order({ phone_number_id: NUMBER, waba_id: WABA, token: "EAAG-token-de-usuario-de-sistema" }));
    const body = (await res.json()) as { data: { connected: boolean; origemGravada: boolean } };

    expect(res.status).toBe(200);
    expect(body.data.connected).toBe(true);
    expect(body.data.origemGravada).toBe(false);
  });
});
