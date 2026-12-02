import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./credentials", async (orig) => ({
  ...(await orig<typeof import("./credentials")>()),
  resolveZernioCreds: vi.fn(async () => ({
    accountId: "acc_1",
    apiKey: "chave-de-teste",
    baseUrl: "https://parceiro.test/api",
    source: "session",
  })),
}));

import { ErroDaTransmissao } from "../transmissao-tipos";
import { destinatarioDoParceiro, transmissaoDoParceiro } from "./transmissao";

const admin = {
  from: () => {
    const q = {
      select: () => q,
      eq: () => q,
      maybeSingle: async () => ({ data: { zernio_account_id: "acc_1" }, error: null }),
    };
    return q;
  },
} as never;

const calls: Array<{ metodo: string; url: string; corpo: unknown }> = [];
let responses: Array<{ status: number; corpo: unknown }> = [];

beforeEach(() => {
  calls.length = 0;
  responses = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: URL | string, init?: RequestInit) => {
      calls.push({
        metodo: init?.method ?? "GET",
        url: String(url),
        corpo: init?.body ? JSON.parse(String(init.body)) : undefined,
      });
      const r = responses.shift() ?? { status: 200, corpo: { success: true } };
      return new Response(JSON.stringify(r.corpo), { status: r.status });
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

const ACCOUNTS = {
  status: 200,
  corpo: { accounts: [{ _id: "acc_1", profileId: { _id: "perfil_1", name: "MP AGENCIA" } }] },
};

describe("Create", () => {
  it("Sends the template with the value already in `components` and the same mapping value", async () => {
    responses = [ACCOUNTS, { status: 200, corpo: { success: true, broadcast: { id: "bc_1", status: "draft" } } }];
    const ops = (await transmissaoDoParceiro(admin, { organizationId: "org-1", channelSessionId: "sess-1" }))!;
    const { id } = await ops.criar({
      nome: "Oferta da Cafeteira",
      modelo: {
        name: "recordatorio_pedido_web",
        language: "pt_BR",
        components: [{ type: "body", parameters: [{ type: "text", text: "Cafeteira Elétrica" }] }],
        valoresDoCorpo: ["Cafeteira Elétrica"],
      },
    });
    expect(id).toBe("bc_1");
    const create = calls[1]!;
    expect(create.url).toBe("https://parceiro.test/api/v1/broadcasts");
    expect(create.corpo).toEqual({
      profileId: "perfil_1",
      accountId: "acc_1",
      platform: "whatsapp",
      name: "Oferta da Cafeteira",
      template: {
        name: "recordatorio_pedido_web",
        language: "pt_BR",
        components: [{ type: "body", parameters: [{ type: "text", text: "Cafeteira Elétrica" }] }],
        variableMapping: { "1": { field: "custom", customValue: "Cafeteira Elétrica" } },
      },
    });
  });

  it("A template without variables carries only name and language", async () => {
    responses = [ACCOUNTS, { status: 200, corpo: { success: true, broadcast: { id: "bc_2" } } }];
    const ops = (await transmissaoDoParceiro(admin, { organizationId: "org-1", channelSessionId: "sess-1" }))!;
    await ops.criar({ nome: "x", modelo: { name: "oferta_cafeteira", language: "pt_BR", components: [], valoresDoCorpo: [] } });
    const bodyLocal = calls.at(-1)!.corpo as { template: unknown };
    expect(bodyLocal.template).toEqual({ name: "oferta_cafeteira", language: "pt_BR" });
  });
});

describe("Add, send, read", () => {
  it("Phones use E.164 with `+` and outcomes are aggregated", async () => {
    responses = [{ status: 200, corpo: { success: true, added: 2, skipped: 1 } }];
    const ops = (await transmissaoDoParceiro(admin, { organizationId: "org-1", channelSessionId: "sess-1" }))!;
    const r = await ops.adicionar("bc_1", ["+5511987654321", "5511912345678", "+55 11 90000 0000"]);
    expect(r).toEqual({ adicionados: 2, pulados: 1 });
    expect(calls[0]!.url).toBe("https://parceiro.test/api/v1/broadcasts/bc_1/recipients");
    expect(calls[0]!.corpo).toEqual({ phones: ["+5511987654321", "+5511912345678", "+5511900000000"] });
  });

  it("Reads returned send state; an unknown state is an error, not invented `completed`", async () => {
    responses = [
      { status: 200, corpo: { success: true, status: "completed", sent: 2, failed: 0, recipientCount: 2 } },
      { status: 200, corpo: { success: true, broadcast: { id: "bc_1", status: "paused_by_meta" } } },
    ];
    const ops = (await transmissaoDoParceiro(admin, { organizationId: "org-1", channelSessionId: "sess-1" }))!;
    expect(await ops.enviar("bc_1")).toEqual({ estado: "completed" });
    await expect(ops.ler("bc_1")).rejects.toBeInstanceOf(ErroDaTransmissao);
  });

  it("Provider rejection becomes ErroDaTransmissao with status and code — 429 means rate limiting", async () => {
    responses = [
      { status: 403, corpo: { error: "Monthly message allowance exceeded", code: "message_allowance_exceeded" } },
      { status: 429, corpo: { error: "Rate limit exceeded" } },
    ];
    const ops = (await transmissaoDoParceiro(admin, { organizationId: "org-1", channelSessionId: "sess-1" }))!;
    const rejection = await ops.enviar("bc_1").catch((e: unknown) => e);
    expect(rejection).toMatchObject({ status: 403, codigo: "message_allowance_exceeded", ehLimiteDeVelocidade: false });
    const limitLocal = await ops.enviar("bc_1").catch((e: unknown) => e);
    expect(limitLocal).toMatchObject({ status: 429, codigo: "http_429", ehLimiteDeVelocidade: true });
  });
});

describe("Per-recipient report", () => {
  it("Reads the row as real evidence delivered it", () => {
    expect(
      destinatarioDoParceiro({
        id: "6ad297966c6c507b49d606a0",
        platformIdentifier: "5511912345678",
        contactName: "+5511912345678",
        status: "delivered",
        messageId: "wamid.HBgMNTk1OTgyNDYxMDE3",
        error: null,
        errorCode: null,
        sentAt: "2026-10-16T21:31:04.508Z",
        deliveredAt: "2026-10-16T21:31:07.000Z",
        readAt: null,
      }),
    ).toEqual({
      telefone: "5511912345678",
      status: "delivered",
      idDaMensagem: "wamid.HBgMNTk1OTgyNDYxMDE3",
      codigoDoErro: null,
      erro: null,
      enviadoEm: "2026-10-16T21:31:04.508Z",
      entregueEm: "2026-10-16T21:31:07.000Z",
      lidoEm: null,
    });
  });

  it("A failure brings numeric code as text and explanation before the short message", () => {
    expect(
      destinatarioDoParceiro({
        platformIdentifier: "5511900000000",
        status: "failed",
        errorCode: 131049,
        error: "Message failed",
        errorExplanation: "Meta chose not to deliver this marketing message.",
      }),
    ).toMatchObject({ status: "failed", codigoDoErro: "131049", erro: "Meta chose not to deliver this marketing message." });
  });

  it("A row without phone or with unknown status vocabulary is ignored", () => {
    expect(destinatarioDoParceiro({ status: "sent" })).toBeNull();
    expect(destinatarioDoParceiro({ platformIdentifier: "5511900000000", status: "queued_somewhere" })).toBeNull();
  });

  it("The page states received row count, which advances `pular` regardless of readability", async () => {
    responses = [
      {
        status: 200,
        corpo: {
          success: true,
          recipients: [{ platformIdentifier: "5511987654321", status: "read" }, { status: "estranho" }],
          pagination: { total: 3, limit: 2, skip: 0, hasMore: true },
        },
      },
    ];
    const ops = (await transmissaoDoParceiro(admin, { organizationId: "org-1", channelSessionId: "sess-1" }))!;
    const p = await ops.destinatarios("bc_1", { pular: 0, quantos: 2 });
    expect(p.lidos).toBe(2);
    expect(p.itens).toHaveLength(1);
    expect(p.temMais).toBe(true);
    expect(p.total).toBe(3);
    expect(calls[0]!.url).toBe("https://parceiro.test/api/v1/broadcasts/bc_1/recipients?limit=2&skip=0");
  });

  it("A response lacking a list or pagination does not become an empty page", async () => {
    const ops = (await transmissaoDoParceiro(admin, { organizationId: "org-1", channelSessionId: "sess-1" }))!;
    for (const bodyLocal2 of [
      { success: true },
      { success: true, recipients: [] },
      { success: true, recipients: [], pagination: { total: 0 } },
      { success: true, pagination: { total: 0, hasMore: false } },
    ]) {
      responses = [{ status: 200, corpo: bodyLocal2 }];
      await expect(ops.destinatarios("bc_1", { pular: 0, quantos: 2 })).rejects.toMatchObject({
        status: 502,
        codigo: "relatorio_inesperado",
      });
    }
  });

  it("Without pagination `total`, total remains unknown", async () => {
    responses = [{ status: 200, corpo: { success: true, recipients: [], pagination: { hasMore: false } } }];
    const ops = (await transmissaoDoParceiro(admin, { organizationId: "org-1", channelSessionId: "sess-1" }))!;
    await expect(ops.destinatarios("bc_1", { pular: 0, quantos: 2 })).resolves.toMatchObject({ lidos: 0, total: null });
  });
});

describe("Cancel", () => {
  it("400 for already finished or still draft is not a cancellation failure", async () => {
    responses = [{ status: 400, corpo: { error: "Cannot cancel in current status" } }];
    const ops = (await transmissaoDoParceiro(admin, { organizationId: "org-1", channelSessionId: "sess-1" }))!;
    await expect(ops.cancelar("bc_1")).resolves.toBeUndefined();
    expect(calls[0]!.url).toBe("https://parceiro.test/api/v1/broadcasts/bc_1/cancel");
  });

  it("Other rejection propagates so the campaign records inability to stop the provider", async () => {
    responses = [{ status: 500, corpo: { error: "boom" } }];
    const ops = (await transmissaoDoParceiro(admin, { organizationId: "org-1", channelSessionId: "sess-1" }))!;
    await expect(ops.cancelar("bc_1")).rejects.toBeInstanceOf(ErroDaTransmissao);
  });
});

describe("Discard", () => {
  const open = async () =>
    (await transmissaoDoParceiro(admin, { organizationId: "org-1", channelSessionId: "sess-1" }))!;

  it("Deletes the draft using the specified DELETE", async () => {
    const ops = await open();
    await expect(ops.descartar("bc_1")).resolves.toBe(true);
    expect(calls[0]).toMatchObject({ metodo: "DELETE", url: "https://parceiro.test/api/v1/broadcasts/bc_1" });
  });

  it("404 means already absent — the desired outcome", async () => {
    responses = [{ status: 404, corpo: { error: "Not found" } }];
    await expect((await open()).descartar("bc_1")).resolves.toBe(true);
  });

  it("400 means no longer draft and nothing was deleted", async () => {
    responses = [{ status: 400, corpo: { error: "Only drafts can be deleted" } }];
    await expect((await open()).descartar("bc_1")).resolves.toBe(false);
  });

  it("Other rejection propagates instead of forgetting the ID while the draft remains", async () => {
    responses = [{ status: 500, corpo: { error: "boom" } }];
    await expect((await open()).descartar("bc_1")).rejects.toBeInstanceOf(ErroDaTransmissao);
  });
});
