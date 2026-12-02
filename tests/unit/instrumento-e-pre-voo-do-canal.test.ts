import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it, vi } from "vitest";

let inserido: Record<string, unknown> | null = null;
let updated: Record<string, unknown> | null = null;
let errorInsert: { message: string } | null = null;
let rowTemplate: Record<string, unknown> | null = null;
let errorSelect: { message: string } | null = null;

const admin = {
  from() {
    return {
      insert(payload: Record<string, unknown>) {
        inserido = payload;
        return {
          select: () => ({
            maybeSingle: async () =>
              errorInsert ? { data: null, error: errorInsert } : { data: { id: "log-1" }, error: null },
          }),
        };
      },
      update(payload: Record<string, unknown>) {
        updated = payload;
        return { eq: async () => ({ error: null }) };
      },
      select() {
        const chain: Record<string, unknown> = {
          eq: () => chain,
          is: () => chain,
          maybeSingle: async () =>
            errorSelect ? { data: null, error: errorSelect } : { data: rowTemplate, error: null },
        };
        return chain;
      },
    };
  },
} as never;

beforeEach(() => {
  inserido = null;
  updated = null;
  errorInsert = null;
  errorSelect = null;
  rowTemplate = null;
});

describe("the raw body archive", () => {
  async function open(rawBody: string, headers: Headers) {
    const { abrirArquivoDoWebhook: openFileDoWebhook } = await import("@/lib/channels/arquivo-de-webhook");
    return openFileDoWebhook(admin, {
      organizationId: "org-1",
      channelSessionId: "sessao-1",
      provider: "canal-de-teste",
      rawBody,
      headers,
    });
  }

  it("records the RAW body, and not just the interpreted one", async () => {


    await open('{"event":"x"}', new Headers());
    expect(inserido).toMatchObject({ raw_body: '{"event":"x"}', status: "received" });
  });

  it("the provider comes from the caller, never from a literal", async () => {
    await open("{}", new Headers());
    expect(inserido).toMatchObject({ provider: "canal-de-teste" });
  });

  it("body that is NOT JSON is also archived", async () => {


    const id = await open("<html>erro do proxy</html>", new Headers());
    expect(id).toBe("log-1");
    expect(inserido).toMatchObject({ raw_body: "<html>erro do proxy</html>", payload_parsed: null });
  });

  it("payload that is LIST does not go to the object column", async () => {
    await open("[1,2,3]", new Headers());
    expect(inserido).toMatchObject({ payload_parsed: null, raw_body: "[1,2,3]" });
  });

  it("keep the signature but NEVER the credential", async () => {


    const h = new Headers({
      "x-zernio-signature": "abc123",
      authorization: "Bearer segredo",
      "x-api-key": "chave",
      cookie: "sessao=1",
    });
    await open("{}", h);
    const headersLocal = inserido?.headers as Record<string, string>;
    expect(headersLocal["x-zernio-signature"]).toBe("abc123");
    expect(Object.keys(headersLocal), "vazou credencial para o arquivo").not.toContain("authorization");
    expect(Object.keys(headersLocal)).not.toContain("x-api-key");
    expect(Object.keys(headersLocal)).not.toContain("cookie");
  });

  it("failure to archive DOES NOT drop intake", async () => {


    errorInsert = { message: "tabela indisponível" };
    await expect(open("{}", new Headers())).resolves.toBeNull();
  });

  it("close without id is no-op, not exception", async () => {
    const { fecharArquivoDoWebhook: closeFileDoWebhook } = await import("@/lib/channels/arquivo-de-webhook");
    await expect(
      closeFileDoWebhook(admin, null, { status: "processed", validSignature: true }),
    ).resolves.toBeUndefined();
    expect(updated).toBeNull();
  });

  it("the outcome closes the line", async () => {
    const { fecharArquivoDoWebhook: closeFileDoWebhook } = await import("@/lib/channels/arquivo-de-webhook");
    await closeFileDoWebhook(admin, "log-1", {
      status: "error",
      validSignature: false,
      erro: "bad_signature",
    });
    expect(updated).toMatchObject({ status: "error", valid_signature: false });
  });
});

describe("the route calls the file on both sides", () => {


  const ROUTE = readFileSync("app/api/v1/webhooks/_entrada-do-canal.ts", "utf8");

  it("open BEFORE processing", () => {


    const opening = ROUTE.indexOf("abrirArquivoDoWebhook");
    const processing = ROUTE.indexOf("await handleInboundWebhook");
    expect(opening).toBeGreaterThan(-1);
    expect(opening, "o arquivo abre depois do processamento").toBeLessThan(processing);
  });

  it("closes on ALL outcomes — success, decline, exception, invalid signature and other account", () => {
    const fechamentos = [...ROUTE.matchAll(/await fecharArquivoDoWebhook\(/g)];
    expect(fechamentos.length, "algum desfecho deixa a linha eternamente 'received'").toBe(6);
  });
});

describe("the pre-flight of the definition", () => {
  async function check(values: Record<string, string> = {}) {
    const { conferirDefinicao: checkDefinition } = await import("@/lib/channels/conferir-definicao");
    return checkDefinition(admin, {
      organizationId: "org-1",
      channelSessionId: "sessao-1",
      name: "boas_vindas",
      language: "pt_BR",
      values,
    });
  }

  it("refuses definition that is NOT approved, saying what state it is in", async () => {
    rowTemplate = {
      name: "boas_vindas",
      language: "pt_BR",
      status: "REJECTED",
      contract_hash: "h1",
      components: [],
    };
    await expect(check()).rejects.toThrow(/template_not_approved.*REJECTED/s);
  });

  it("refuses when value is missing, and says WHICH is missing", async () => {


    rowTemplate = {
      name: "boas_vindas",
      language: "pt_BR",
      status: "APPROVED",
      contract_hash: "h1",
      components: [{ type: "BODY", text: "Olá {{1}}, seu pedido {{2}} saiu." }],
    };
    await expect(check({})).rejects.toThrow(/template_missing_values/);
  });

  it("lets it pass when the values are complete", async () => {
    rowTemplate = {
      name: "boas_vindas",
      language: "pt_BR",
      status: "APPROVED",
      contract_hash: "h1",
      components: [{ type: "BODY", text: "Olá {{1}}." }],
    };
    const contract = await check({ "1": "Marcela" });
    expect(contract?.slots.map((s) => s.key)).toEqual(["1"]);
  });

  it("NOT mirrored definition passes — provider is the authority, not the mirror", async () => {


    rowTemplate = null;
    await expect(check()).resolves.toBeNull();
  });

  it("READ failure does not result in refusal to send", async () => {

    errorSelect = { message: "banco fora" };
    await expect(check()).resolves.toBeNull();
  });

  it("requires name and language", async () => {
    const { conferirDefinicao: checkDefinition } = await import("@/lib/channels/conferir-definicao");
    await expect(
      checkDefinition(admin, {
        organizationId: "org-1",
        channelSessionId: null,
        name: "",
        language: "pt_BR",
        values: {},
      }),
    ).rejects.toThrow(/template_incompleto/);
  });
});

describe("pre-flight runs before choosing transportation", () => {
  const HANDLER = readFileSync("app/api/v1/messages/_handler.ts", "utf8");

  it("applies to BOTH model submission paths", () => {


    const preVoo = HANDLER.indexOf("await conferirDefinicao(");
    const choice = HANDLER.indexOf("externalId = adapter.sendTemplate");
    expect(preVoo).toBeGreaterThan(-1);
    expect(preVoo, "o pré-voo ficou depois da escolha de transporte").toBeLessThan(choice);
  });

  it("Check the definition of THIS connection", () => {


    expect(HANDLER).toMatch(/channelSessionId: c\.channel_session_id/);
  });
});

describe("prey rescue does not touch channels it cannot reach", () => {
  const WATCHDOG = readFileSync("lib/agent-engine/edge/crm/session-reconciler.ts", "utf8");

  it("filters for sessions that this transport resolves", () => {


    expect(WATCHDOG).toMatch(/and s\.waha_session_name is not null/);
  });

  it("but COUNT those who were left out — silence is what made it last", () => {
    expect(WATCHDOG).toMatch(/mensagens presas em canal que este resgate não alcança/);
  });

  it("and don't send them back from here", () => {


    const sends = [...WATCHDOG.matchAll(/\/api\/sendText/g)];
    expect(sends.length, "apareceu um segundo caminho de envio no watchdog").toBe(1);
  });
});
