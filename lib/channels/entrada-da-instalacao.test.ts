import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ segredo: vi.fn() }));
vi.mock("./zernio/webhook-da-instalacao", () => ({ segredoDoWebhookDaInstalacao: h.segredo }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));

import { resolverEntradaDaInstalacao } from "./entrada-da-instalacao";

const SECRET = "segredo-da-instalacao-de-teste-0123456789";
const ACCOUNT = "b".repeat(24);

function signed(eventLocal: Record<string, unknown>, secretLocal = SECRET) {
  const body = JSON.stringify(eventLocal);
  const headers = new Headers({
    "x-zernio-signature": createHmac("sha256", secretLocal).update(body, "utf8").digest("hex"),
  });
  return { corpo: body, headers };
}

function database(rows: Record<string, unknown>[]) {
  const queries: Array<Record<string, unknown>> = [];
  const admin = {
    from: (table: string) => {
      const f: Record<string, unknown> = { tabela: table };
      queries.push(f);
      const q = {
        select: () => q,
        eq: (k: string, v: unknown) => ((f[k] = v), q),
        is: (k: string, v: unknown) => ((f[`is:${k}`] = v), q),
        limit: (n: number) => ((f.limit = n), q),
        then: (resolve: (r: unknown) => void) => resolve({ data: rows, error: null }),
      };
      return q;
    },
  };
  return { admin: admin as never, consultas: queries };
}

const session = (id: string, phone: string | null = "+5511987650001") => ({
  id,
  organization_id: `org-${id}`,
  provider: "zernio",
  display_name: "Store",
  phone_number: phone,
  archived_at: null,
});

beforeEach(() => {
  vi.clearAllMocks();
  h.segredo.mockResolvedValue(SECRET);
});

describe("Authentication", () => {
  it("Without an installation webhook: 404 without reading the database", async () => {
    h.segredo.mockResolvedValue(null);
    const { admin, consultas: queriesLocal } = database([session("a")]);
    const { corpo: bodyLocal, headers } = signed({ event: "message.received", account: { id: ACCOUNT } });
    expect(await resolverEntradaDaInstalacao(admin, bodyLocal, headers)).toEqual({
      tipo: "recusa",
      status: 404,
      motivo: "sem_webhook_da_instalacao",
    });
    expect(queriesLocal).toEqual([]);
  });

  it("A signature using another secret returns 401 without reading the database", async () => {
    const { admin, consultas: queriesLocal2 } = database([session("a")]);
    const { corpo: bodyLocal2, headers } = signed(
      { event: "message.received", account: { id: ACCOUNT } },
      "outro-segredo-qualquer-123456",
    );
    expect(await resolverEntradaDaInstalacao(admin, bodyLocal2, headers)).toMatchObject({
      tipo: "recusa",
      status: 401,
    });
    expect(queriesLocal2).toEqual([]);
  });
});

describe("Routing", () => {
  it("An account event selects that account's ACTIVE one-click session", async () => {
    const { admin, consultas: queriesLocal3 } = database([session("a")]);
    const { corpo: bodyLocal3, headers } = signed({ event: "message.received", account: { id: ACCOUNT } });
    expect(await resolverEntradaDaInstalacao(admin, bodyLocal3, headers)).toEqual({
      tipo: "sessao",
      sessao: session("a"),
      secret: SECRET,
    });
    expect(queriesLocal3[0]).toMatchObject({
      tabela: "channel_sessions",
      provider: "zernio",
      zernio_credencial_da_instalacao: true,
      "is:archived_at": null,
      zernio_account_id: ACCOUNT,
      limit: 2,
    });
  });

  it("An account absent from all one-click connections is discarded", async () => {
    const { admin } = database([]);
    const { corpo: bodyLocal4, headers } = signed({ event: "message.received", account: { id: ACCOUNT } });
    expect(await resolverEntradaDaInstalacao(admin, bodyLocal4, headers)).toEqual({
      tipo: "ignorar",
      motivo: "conta_desconhecida",
    });
  });

  it("An account in two active sessions is discarded without choosing one", async () => {
    const { admin } = database([session("a"), session("b")]);
    const { corpo: bodyLocal5, headers } = signed({ event: "message.received", account: { id: ACCOUNT } });
    expect(await resolverEntradaDaInstalacao(admin, bodyLocal5, headers)).toEqual({
      tipo: "ignorar",
      motivo: "conta_em_mais_de_uma_sessao",
    });
  });

  it("A number event without an account selects that number's session", async () => {
    const { admin, consultas: queriesLocal4 } = database([
      session("a", "+5511987650001"),
      session("b", "+5511987650002"),
    ]);
    const { corpo: bodyLocal6, headers } = signed({
      event: "whatsapp.number.suspended",
      number: { phoneNumber: "5511987650002" },
    });
    expect(await resolverEntradaDaInstalacao(admin, bodyLocal6, headers)).toMatchObject({
      tipo: "sessao",
      sessao: { id: "b" },
    });
    expect(queriesLocal4[0]).not.toHaveProperty("zernio_account_id");
  });

  it("A number belonging to no connection is discarded", async () => {
    const { admin } = database([session("a", "+5511987650001")]);
    const { corpo: bodyLocal7, headers } = signed({
      event: "whatsapp.number.suspended",
      number: { phoneNumber: "+5511987659999" },
    });
    expect(await resolverEntradaDaInstalacao(admin, bodyLocal7, headers)).toEqual({
      tipo: "ignorar",
      motivo: "numero_desconhecido",
    });
  });

  it("Provider dashboard test without account or number is discarded with 200", async () => {
    const { admin, consultas: queriesLocal5 } = database([session("a")]);
    const { corpo: bodyLocal8, headers } = signed({ event: "webhook.test", message: "test" });
    expect(await resolverEntradaDaInstalacao(admin, bodyLocal8, headers)).toEqual({
      tipo: "ignorar",
      motivo: "evento_sem_conta",
    });
    expect(queriesLocal5).toEqual([]);
  });
});
