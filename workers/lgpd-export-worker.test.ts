// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { EventRow } from "@/lib/event-log/dispatcher";

const d = vi.hoisted(() => ({
  adminAtual: { valor: null as unknown },
  collectExportData: vi.fn(),
  renderLgpdPdf: vi.fn(),
  signPdfPades: vi.fn(),
  isPadesConfigured: vi.fn(),
  sendExportEmail: vi.fn(),
  audit: vi.fn(),
  perfilDaOrganizacao: vi.fn(),
  marcaDaSaida: vi.fn(),
  valorDaInstalacao: vi.fn(),
  partesDoArquivoDoTitular: vi.fn(),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => d.adminAtual.valor,
}));
vi.mock("@/lib/lgpd/export-collector", () => ({ collectExportData: d.collectExportData }));
vi.mock("@/lib/lgpd/pdf-renderer", () => ({ renderLgpdPdf: d.renderLgpdPdf }));
vi.mock("@/lib/lgpd/pades-signer", () => ({
  signPdfPades: d.signPdfPades,
  isPadesConfigured: d.isPadesConfigured,
}));
vi.mock("@/lib/lgpd/email-delivery", () => ({
  sendExportEmail: d.sendExportEmail,
  hashEmail: (email: string) => `hash:${email}`,
  EmailNotConfigured: class EmailNotConfigured extends Error {},
  EmailSendFailed: class EmailSendFailed extends Error {},
}));
vi.mock("@/lib/audit", () => ({ audit: d.audit }));
vi.mock("@/lib/legal/perfil-do-pais", () => ({ perfilDaOrganizacao: d.perfilDaOrganizacao }));
vi.mock("@/lib/branding/saida", () => ({ outputBranding: d.marcaDaSaida }));
vi.mock("@/lib/instalacao/config", () => ({ valorDaInstalacao: d.valorDaInstalacao }));
vi.mock("@/lib/lgpd/copia-do-titular", () => ({
  partesDoArquivoDoTitular: d.partesDoArquivoDoTitular,
}));

import { processLgpdExport } from "@/workers/lgpd-export-worker";

const ORG = "11111111-1111-4111-8111-111111111111";
const ORDER = "22222222-2222-4222-8222-222222222222";

type Order = Record<string, unknown>;

function createDatabaseFalse(initials: Order[]) {
  const orders = new Map<string, Order>(initials.map((p) => [p.id as string, { ...p }]));
  const effects = { uploads: [] as string[], rpcs: [] as string[] };

  const evaluateTerm = (p: Order, term: string): boolean => {
    const [col = "", op = "", ...rest] = term.split(".");
    const value = rest.join(".");
    if (op === "is" && value === "null") return p[col] === null || p[col] === undefined;
    if (op === "lt") return p[col] != null && String(p[col]) < value;
    throw new Error(`filtro nao suportado no banco falso: ${term}`);
  };

  type Pred = (p: Order) => boolean;

  class Chain {
    ops: Pred[] = [];
    patch: Order | null = null;

    eq(col: string, val: unknown) {
      this.ops.push((p) => p[col] === val);
      return this;
    }
    neq(col: string, val: unknown) {
      this.ops.push((p) => p[col] !== val);
      return this;
    }
    or(expr: string) {
      const termos = expr.split(",");
      this.ops.push((p) => termos.some((t) => evaluateTerm(p, t.trim())));
      return this;
    }
    select(columns: string) {
      return this;
    }
    private executar(): { data: Order[]; error: null } {
      const matched = [...orders.values()].filter((p) => this.ops.every((f) => f(p)));
      if (this.patch) for (const p of matched) Object.assign(p, this.patch);
      return { data: matched, error: null };
    }
    maybeSingle() {
      const { data } = this.executar();
      return { data: data[0] ?? null, error: null };
    }
    then(onF?: (v: unknown) => unknown, onR?: (e: unknown) => unknown) {
      return Promise.resolve(this.executar()).then(onF, onR);
    }
  }

  const admin = {
    from(table: string) {
      if (table !== "lgpd_requests") throw new Error(`tabela inesperada: ${table}`);
      return {
        update: (patch: Order) => {
          const c = new Chain();
          c.patch = patch;
          return c;
        },
        select: (columns: string) => new Chain(),
      };
    },
    rpc: async (name: string) => {
      effects.rpcs.push(name);
      return { data: null, error: null };
    },
    storage: {
      from: (bucket: string) => ({
        upload: async (path: string) => {
          effects.uploads.push(path);
          return { data: { path }, error: null };
        },
        createSignedUrl: async (path: string) => ({
          data: { signedUrl: `https://exemplo.invalid/${bucket}/${path}` },
          error: null,
        }),
      }),
    },
  };

  return {
    admin,
    efeitos: effects,
    pedido: () => ({ ...(orders.get(ORDER) as Order) }),
  };
}

function orderNove(extra: Partial<Order> = {}): Order {
  return {
    id: ORDER,
    organization_id: ORG,
    request_type: "data_request",
    status: "received",
    attempts: 0,
    request_payload: { delivery: { method: "email", address: "titular@exemplo.invalid" } },
    contact_id: null,
    external_customer_id: null,
    export_claimed_at: null,
    result: null,
    ...extra,
  };
}

const ADMIN = "33333333-3333-4333-8333-333333333333";


function event(id: string): EventRow {
  return {
    id,
    organization_id: ORG,
    event_type: "lgpd.data_request_received",
    entity_kind: "lgpd_request",
    entity_id: ORDER,
    payload: {
      request_id: ORDER,
      manually_approved: true,
      approved_by: ADMIN,
      approved_reason: "conferido com o titular",
    },
    metadata: { manually_approved: true },
    consumed_by: [],
    attempts: 0,
  };
}


function eventWithoutApproval(id: string): EventRow {
  return {
    ...event(id),
    payload: { request_id: ORDER, organization_id: ORG, delivery: { method: "email", address: "titular@exemplo.invalid" } },
    metadata: { store_id: "123" },
  };
}

const dataOfExport = () => ({ contact: { email: null }, fuso: "America/Sao_Paulo" });

beforeEach(() => {
  vi.clearAllMocks();
  d.collectExportData.mockImplementation(async () => dataOfExport());
  d.renderLgpdPdf.mockImplementation(async () => Buffer.from("%PDF-falso"));
  d.signPdfPades.mockImplementation(async () => ({
    signed: Buffer.from("%PDF-assinado"),
    sha256: "sha256-falso",
    signed_pades: false,
    warning: null,
  }));
  d.isPadesConfigured.mockImplementation(() => false);
  d.sendExportEmail.mockImplementation(async () => ({ messageId: "msg-1" }));
  d.audit.mockImplementation(async () => undefined);
  d.perfilDaOrganizacao.mockImplementation(async () => ({ codigo: "BR", calendario: { feriados: [] } }));
  d.marcaDaSaida.mockImplementation(async () => ({ nome: "Organization", logoUrl: null, accentHex: "#123456" }));
  d.valorDaInstalacao.mockImplementation(async () => ({ valor: null }));
  d.partesDoArquivoDoTitular.mockImplementation(() => (async function* () {
    yield "{}";
  })());
});

describe("holder export is claimed per order (issue #2751)", () => {
  it("⭐ two events from the same order (two clicks, or retry + click) generate ONE export", async () => {
    const database = createDatabaseFalse([orderNove()]);
    d.adminAtual.valor = database.admin;



    let release: () => void = () => {};
    d.collectExportData.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve(dataOfExport());
        }),
    );

    const first = processLgpdExport(event("e1"));
    await vi.waitFor(() => expect(d.collectExportData).toHaveBeenCalledTimes(1));

    const second = await processLgpdExport(event("e2"));
    expect(second.status).toBe("skipped");
    expect(second.detail).toBe("already_in_flight");

    release();
    const result = await first;
    expect(result.status).toBe("ok");

    expect(d.renderLgpdPdf, "o segundo emissor voltou a montar o PDF").toHaveBeenCalledTimes(1);
    expect(d.sendExportEmail, "o segundo emissor voltou a mandar o e-mail").toHaveBeenCalledTimes(1);
    expect(database.efeitos.uploads.filter((p) => p.endsWith("/report.pdf"))).toHaveLength(1);
    expect(database.efeitos.uploads.filter((p) => p.endsWith("/data.json"))).toHaveLength(1);
    expect(database.pedido().attempts, "attempts contou as duas execuções").toBe(1);
    expect(database.pedido().status).toBe("completed");
  });

  it("WON claim is resumed (process dropped in the middle)", async () => {
    const database = createDatabaseFalse([
      orderNove({
        status: "processing",
        attempts: 1,
        export_claimed_at: new Date(Date.now() - 11 * 60 * 1000).toISOString(),
      }),
    ]);
    d.adminAtual.valor = database.admin;

    const result = await processLgpdExport(event("e3"));
    expect(result.status).toBe("ok");
    expect(database.pedido().attempts).toBe(2);
    expect(database.pedido().status).toBe("completed");
  });

  it("FRESCA claim is not resumed even without anyone running now", async () => {
    const database = createDatabaseFalse([
      orderNove({ status: "processing", attempts: 1, export_claimed_at: new Date().toISOString() }),
    ]);
    d.adminAtual.valor = database.admin;

    const result = await processLgpdExport(event("e4"));
    expect(result.status).toBe("skipped");
    expect(result.detail).toBe("already_in_flight");
    expect(d.renderLgpdPdf).not.toHaveBeenCalled();
  });

  it("failure CLEARS the claim and retry does not wait for the orphan window", async () => {
    const database = createDatabaseFalse([orderNove()]);
    d.adminAtual.valor = database.admin;

    d.collectExportData.mockRejectedValueOnce(new Error("coleta falhou"));
    const failure = await processLgpdExport(event("e5"));
    expect(failure.status).toBe("error");
    expect(database.pedido().status).toBe("received");
    expect(database.pedido().export_claimed_at).toBeNull();


    const retry = await processLgpdExport(event("e6"));
    expect(retry.status).toBe("ok");
    expect(database.pedido().attempts).toBe(2);
  });

  it("email failure ALSO clears the claim (Resend retry does not wait)", async () => {
    const database = createDatabaseFalse([orderNove()]);
    d.adminAtual.valor = database.admin;

    d.sendExportEmail.mockRejectedValueOnce(new Error("resend fora do ar"));
    const failure = await processLgpdExport(event("e8"));
    expect(failure.status).toBe("error");
    expect(database.pedido().status).toBe("received");
    expect(database.pedido().export_claimed_at).toBeNull();

    const retry = await processLgpdExport(event("e9"));
    expect(retry.status).toBe("ok");
    expect(database.pedido().attempts).toBe(2);
  });

  it("bank error in the claim returns error, and the event is not consumed", async () => {
    const database = createDatabaseFalse([orderNove()]);


    const fromOriginal = database.admin.from.bind(database.admin);
    d.adminAtual.valor = {
      ...database.admin,
      from: (table: string) => {
        const t = fromOriginal(table);
        return {
          ...t,
          update: (patch: Order) =>
            Object.assign(t.update(patch), {
              select: async () => ({
                data: null,
                error: { code: "57014", message: "canceling statement due to statement timeout" },
              }),
            }),
        };
      },
    };

    const result = await processLgpdExport(event("e10"));
    expect(result.status, "o dreno consumiria o evento e o pedido ficaria sem export").toBe("error");
    expect(result.detail).toBe("claim_failed: 57014");
    expect(d.renderLgpdPdf).not.toHaveBeenCalled();
    expect(database.efeitos.uploads).toHaveLength(0);
    expect(d.sendExportEmail).not.toHaveBeenCalled();
  });

  it("completed order does not re-export", async () => {
    const database = createDatabaseFalse([orderNove({ status: "completed", attempts: 1 })]);
    d.adminAtual.valor = database.admin;

    const result = await processLgpdExport(event("e7"));
    expect(result.status).toBe("skipped");
    expect(result.detail).toBe("already_completed");
    expect(d.renderLgpdPdf).not.toHaveBeenCalled();
    expect(d.sendExportEmail).not.toHaveBeenCalled();
  });
});

describe("Nuvemshop's request awaits approval (doc 134, option A)", () => {
  it("⭐ nothing is assembled or sent before approval; after clicking, it is sent", async () => {
    const database = createDatabaseFalse([orderNove()]);
    d.adminAtual.valor = database.admin;



    const before = await processLgpdExport(eventWithoutApproval("n1"));
    expect(before.status).toBe("skipped");
    expect(before.detail).toBe("awaiting_approval");
    expect(d.collectExportData, "montou o arquivo antes da aprovação").not.toHaveBeenCalled();
    expect(d.renderLgpdPdf).not.toHaveBeenCalled();
    expect(d.sendExportEmail, "enviou ao titular antes da aprovação").not.toHaveBeenCalled();
    expect(database.efeitos.uploads).toHaveLength(0);
    expect(database.pedido().status, "o pedido deixou de esperar o clique").toBe("received");
    expect(database.pedido().attempts).toBe(0);
    expect(database.pedido().export_claimed_at).toBeNull();


    const after = await processLgpdExport(event("n2"));
    expect(after.status).toBe("ok");
    expect(d.sendExportEmail).toHaveBeenCalledTimes(1);
    expect(d.sendExportEmail.mock.calls[0]?.[0]).toMatchObject({ to: "titular@exemplo.invalid" });
    expect(database.pedido().status).toBe("completed");
  });

  it("tag needs author: manually_approved without approved_by does not export", async () => {
    const database = createDatabaseFalse([orderNove()]);
    d.adminAtual.valor = database.admin;

    const withoutAuthor = event("n3");
    withoutAuthor.payload = { request_id: ORDER, manually_approved: true };
    const result = await processLgpdExport(withoutAuthor);
    expect(result.detail).toBe("awaiting_approval");
    expect(d.sendExportEmail).not.toHaveBeenCalled();
    expect(database.pedido().status).toBe("received");
  });
});
