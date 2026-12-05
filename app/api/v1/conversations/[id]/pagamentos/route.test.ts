import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { bancoFalso, type BancoFalso, type Resposta } from "@/tests/helpers/banco-falso-da-cobranca";

const h = vi.hoisted(() => ({
  autorizado: true,
  idioma: "pt-BR" as string,
  ligado: true,
  base: "https://crm.exemplo.com.br",
  chamadas: [] as unknown[],
  resultado: {} as unknown,
  auditorias: [] as Array<Record<string, unknown>>,
  /** What the requester's SESSION reads from `conversations` (under the applied policy). */
  leituraDaSessao: {} as Resposta,
  sessao: undefined as unknown as BancoFalso,
}));

vi.mock("@/lib/auth/require-role", () => ({
  requireRole: async () =>
    h.autorizado
      ? {
          ok: true,
          user: { id: "cccccccc-0000-4000-8000-0000000000ee", idioma: h.idioma },
          org: { orgId: "cccccccc-0000-4000-8000-000000000001", role: "agent" },
        }
      : { ok: false, response: new Response("{}", { status: 403 }) },
}));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));
vi.mock("@/lib/instalacao/modulos", () => ({ isModuleEnabled: async () => h.ligado }));
vi.mock("@/lib/env", () => ({
  env: {
    get NEXT_PUBLIC_APP_URL() {
      return h.base;
    },
  },
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => h.sessao.cliente }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock("@/lib/audit", () => ({
  audit: async (entrada: Record<string, unknown>) => {
    h.auditorias.push(entrada);
  },
}));
vi.mock("@/lib/pagamentos/registrar", () => ({
  registrarRecebimento: async (_admin: unknown, entrada: unknown) => {
    h.chamadas.push(entrada);
    return h.resultado;
  },
}));

import { POST } from "./route";

const ORG = "cccccccc-0000-4000-8000-000000000001";
const CONVERSATION = "cccccccc-0000-4000-8000-000000000002";
const REC = "cccccccc-0000-4000-8000-000000000005";
const PAYMENT_TOKEN = "segredo-deste-recebimento-com-43-caracteres-x";

const requestPayment = (body: Record<string, unknown> = { provedor: "infinitepay", valor_cents: 15000 }, conversation = CONVERSATION) =>
  POST(
    new NextRequest(`http://localhost/api/v1/conversations/${conversation}/pagamentos`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: conversation }) },
  );

const successFixture = {
  ok: true,
  token: PAYMENT_TOKEN,
  recebimento: {
    id: REC,
    organization_id: ORG,
    conversation_id: CONVERSATION,
    lead_id: null,
    provedor: "infinitepay",
    external_id: null,
    valor_cents: 15000,
    moeda: "BRL",
    status: "pendente",
    pago_em: null,
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  h.autorizado = true;
  h.idioma = "pt-BR";
  h.ligado = true;
  h.base = "https://crm.exemplo.com.br";
  h.chamadas = [];
  h.auditorias = [];
  h.resultado = successFixture;
  h.leituraDaSessao = { data: { id: CONVERSATION } };
  h.sessao = bancoFalso(() => h.leituraDaSessao);
});

describe("POST /api/v1/conversations/[id]/pagamentos", () => {
  it("⭐ records the payment and returns the notification URL with receipt ID and one-time secret, without caching", async () => {
    const response = await requestPayment();
    expect(response.status).toBe(201);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const { data } = (await response.json()) as { data: { url_do_aviso: string; recebimento_id: string } };
    const url = new URL(data.url_do_aviso);
    expect(url.origin + url.pathname).toBe("https://crm.exemplo.com.br/api/v1/webhooks/pagamento/infinitepay");
    expect(url.searchParams.get("r")).toBe(REC);
    expect(url.searchParams.get("t")).toBe(PAYMENT_TOKEN);
    expect(h.chamadas).toEqual([{ organizationId: ORG, conversationId: CONVERSATION, provedor: "infinitepay", valorCents: 15000 }]);
  });

  it("⭐ audits the record without the secret", async () => {
    await requestPayment();
    expect(h.auditorias).toHaveLength(1);
    expect(h.auditorias[0]).toMatchObject({ action: "pagamento.link_registrado", organizationId: ORG, resourceId: REC });
    expect(JSON.stringify(h.auditorias)).not.toContain(PAYMENT_TOKEN);
  });

  it("⭐ returns 404 and records nothing when the module is disabled", async () => {
    h.ligado = false;
    expect((await requestPayment()).status).toBe(404);
    expect(h.chamadas).toEqual([]);
  });

  it("⭐ returns 503 BEFORE writing when the installation has no public https address (the notification would never arrive)", async () => {
    for (const baseUrl of ["http://localhost:3000", "https://placeholder.invalid"]) {
      h.base = baseUrl;
      const response = await requestPayment();
      expect(response.status).toBe(503);
    }
    expect(h.chamadas).toEqual([]);
  });

  it("returns the RBAC denial without recording anything when the user lacks the agent role", async () => {
    h.autorizado = false;
    expect((await requestPayment()).status).toBe(403);
    expect(h.chamadas).toEqual([]);
  });

  it("returns 400 for an extra body field (the body organization_id is NEVER trusted)", async () => {
    const response = await requestPayment({ provedor: "infinitepay", valor_cents: 15000, organization_id: "outra" });
    expect(response.status).toBe(400);
    expect(h.chamadas).toEqual([]);
  });

  it.each([{ provedor: "outro", valor_cents: 100 }, { provedor: "infinitepay", valor_cents: 0 }])(
    "invalid request %j: 400",
    async (body) => {
      expect((await requestPayment(body)).status).toBe(400);
      expect(h.chamadas).toEqual([]);
    },
  );

  it.each(["12a", "USD", "brl"])("⭐ currency %j: 400 and nothing recorded (BRL only)", async (currency) => {
    const response = await requestPayment({ provedor: "infinitepay", valor_cents: 15000, moeda: currency });
    expect(response.status).toBe(400);
    expect(h.chamadas).toEqual([]);
  });

  it("control: explicitly specifying BRL records the payment", async () => {
    const response = await requestPayment({ provedor: "infinitepay", valor_cents: 15000, moeda: "BRL" });
    expect(response.status).toBe(201);
    expect(h.chamadas).toEqual([{ organizationId: ORG, conversationId: CONVERSATION, provedor: "infinitepay", valorCents: 15000, moeda: "BRL" }]);
  });

  it("returns 400 when the conversation ID is not a UUID", async () => {
    expect((await requestPayment(undefined, "nao-e-uuid")).status).toBe(400);
  });

  it("⭐ reads the conversation through the requester's SESSION using its ID and organization", async () => {
    await requestPayment();
    const reads = h.sessao.cadeias.filter((c) => c.tabela === "conversations");
    expect(reads).toHaveLength(1);
    const filters = reads[0]!.passos.filter((p) => p.metodo === "eq").map((p) => p.args);
    expect(filters).toContainEqual(["id", CONVERSATION]);
    expect(filters).toContainEqual(["organization_id", ORG]);
  });

  it("⭐ returns 404 and records nothing when the session cannot see the conversation", async () => {
    h.leituraDaSessao = { data: null };
    const response = await requestPayment();
    expect(response.status).toBe(404);
    expect(h.chamadas).toEqual([]);
    expect(h.auditorias).toEqual([]);
  });

  it("returns 500 and records nothing when reading the conversation through the session fails", async () => {
    h.leituraDaSessao = { error: { code: "XX000", message: "queda" } };
    expect((await requestPayment()).status).toBe(500);
    expect(h.chamadas).toEqual([]);
  });

  it("⭐ returns error messages in the requester's language", async () => {
    h.idioma = "es";
    const readMessage = async (response: Response) =>
      ((await response.json()) as { error: { message: string } }).error.message;

    h.leituraDaSessao = { data: null };
    expect(await readMessage(await requestPayment())).toBe("Conversation not found.");

    h.leituraDaSessao = { data: { id: CONVERSATION } };
    expect(await readMessage(await requestPayment({ provedor: "infinitepay", valor_cents: 15000, moeda: "USD" }))).toBe("Invalid request.");

    h.resultado = { ok: false, code: "internal_error", message: "Couldn't record the payment.", status: 500 };
    expect(await readMessage(await requestPayment())).toBe("No fue posible registrar el pago.");
  });

  it("passes through a 404 when recording rejects a conversation from another organization", async () => {
    h.resultado = { ok: false, code: "not_found", message: "Conversation not found.", status: 404 };
    expect((await requestPayment()).status).toBe(404);
    expect(h.auditorias).toEqual([]);
  });
});
