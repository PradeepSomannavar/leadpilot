// @vitest-environment node
import { createServer, type Server, type ServerResponse } from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { googleTransport, GoogleHttpError } from "@/lib/agenda/google/transport";
import { classificarErroDoGoogle } from "@/lib/agenda/google/erros";
import { mensagemDaRecusaDePublicacao } from "@/lib/agenda/google/sync-executor";

let server: Server;
let base: string;
let respond: (res: ServerResponse) => void;

beforeAll(async () => {
  server = createServer((req, res) => {
    req.resume();
    respond(res);
  });
  await new Promise<void>((resolves) => server.listen(0, "127.0.0.1", resolves));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("receiver");
  base = `http://127.0.0.1:${address.port}`;
});
afterAll(
  () => new Promise<void>((resolves, reject) => server.close((e) => (e ? reject(e) : resolves()))),
);
beforeEach(() => {
  respond = (res) => {
    res.setHeader("content-type", "application/json; charset=UTF-8");
    res.statusCode = 200;
    res.end(JSON.stringify({ id: "event /exact", etag: '"v2"' }));
  };
});

const api = () =>
  googleTransport("test-token", (url, init) =>
    fetch(`${base}${new URL(String(url)).pathname}${new URL(String(url)).search}`, init),
  );


async function refusalOfPublication(): Promise<unknown> {
  try {
    await api().write("primary/calendar@example.test", "event /exact", "PATCH", { summary: "x" }, '"v1"');
  } catch (e) {
    return e;
  }
  throw new Error("o receiver recusou e o transporte não lançou nada.");
}


const BODY_OF_REFUSAL = {
  error: {
    code: 400,
    message: "Invalid attendee: maria.souza@exemplo.test não pode ser convidada",
    status: "INVALID_ARGUMENT",
    errors: [
      {
        domain: "global",
        reason: "invalid",
        message: "Invalid attendee: maria.souza@exemplo.test — Consulta de rotina",
      },
    ],
  },
};

describe("Google's refusal to publish: the reason goes back to the persisted phrase", () => {
  it("the persisted phrase brings the reason (invalid) and the status", async () => {
    respond = (res) => {
      res.setHeader("content-type", "application/json; charset=UTF-8");
      res.statusCode = 400;
      res.end(JSON.stringify(BODY_OF_REFUSAL));
    };
    const error = await refusalOfPublication();
    const message = mensagemDaRecusaDePublicacao(error, "PATCH");
    expect(message).toContain("invalid");
    expect(message).toContain("HTTP 400");
  });

  it("nothing from Google's human body leaks into the persisted phrase", async () => {
    respond = (res) => {
      res.setHeader("content-type", "application/json; charset=UTF-8");
      res.statusCode = 400;
      res.end(JSON.stringify(BODY_OF_REFUSAL));
    };
    const message = mensagemDaRecusaDePublicacao(await refusalOfPublication(), "PATCH");
    expect(message).not.toContain("maria.souza@exemplo.test");
    expect(message).not.toContain("Invalid attendee");
    expect(message).not.toContain("Consulta de rotina");
    expect(message).not.toContain("@");
  });

  it("Google quota denial reads as waiting, not lack of permission", async () => {
    respond = (res) => {
      res.setHeader("content-type", "application/json; charset=UTF-8");
      res.statusCode = 403;
      res.end(
        JSON.stringify({
          error: {
            code: 403,
            message: "Quota exceeded for quota metric 'Queries'",
            errors: [{ domain: "usageLimits", reason: "rateLimitExceeded" }],
          },
        }),
      );
    };
    const error = await refusalOfPublication();
    expect(classificarErroDoGoogle(error, "atualizar").desfecho).toBe("recuar");
    expect(mensagemDaRecusaDePublicacao(error, "PATCH").toLowerCase()).toContain("ratelimitexceeded");
  });

  it("classify the error thrown by the transport sees status and reason", async () => {
    respond = (res) => {
      res.setHeader("content-type", "application/json; charset=UTF-8");
      res.statusCode = 400;
      res.end(JSON.stringify(BODY_OF_REFUSAL));
    };
    const error = await refusalOfPublication();
    expect(error).toBeInstanceOf(GoogleHttpError);
    expect(classificarErroDoGoogle(error, "atualizar")).toMatchObject({
      desfecho: "permanente",
      status: 400,
      motivo: "invalid",
    });
  });

  it("Non-JSON error body does not break refusal or invent reason", async () => {
    respond = (res) => {
      res.setHeader("content-type", "text/html");
      res.statusCode = 502;
      res.end("<html><body>Bad gateway</body></html>");
    };
    const error = await refusalOfPublication();
    expect(error).toBeInstanceOf(GoogleHttpError);
    const message = mensagemDaRecusaDePublicacao(error, "PATCH");
    expect(message).toContain("HTTP 502");
    expect(message).not.toContain("Bad gateway");
    expect(classificarErroDoGoogle(error, "atualizar").desfecho).toBe("transitorio");
  });

  it("Non-Google JSON body does not carry free text for persisted phrase", async () => {


    for (const body of [
      { error: "Maria maria@x.test recusou" },
      { errors: [{ reason: "Convidado joao@y.test inválido" }] },
    ]) {
      respond = (res) => {
        res.setHeader("content-type", "application/json; charset=UTF-8");
        res.statusCode = 400;
        res.end(JSON.stringify(body));
      };
      const message = mensagemDaRecusaDePublicacao(await refusalOfPublication(), "PATCH");
      expect(message).toContain("HTTP 400");
      expect(message).not.toContain("@");
    }
  });

  it("404 of the CALENDAR after the missing event does not become 'event disappeared' nor 'was already done'", async () => {
    respond = (res) => {
      res.setHeader("content-type", "application/json; charset=UTF-8");
      res.statusCode = 404;
      res.end(JSON.stringify({ error: { code: 404, errors: [{ reason: "notFound" }] } }));
    };
    const reading = await api()
      .get("primary/calendar@example.test", "event /exact")
      .then(() => null, (e: unknown) => e);
    expect(mensagemDaRecusaDePublicacao(reading, "PATCH")).toContain("the Google calendar no longer exists, or the account lost access to it");
    const clear = await api()
      .write("primary/calendar@example.test", "event /exact", "DELETE", undefined, '"v1"')
      .then(() => null, (e: unknown) => e);
    expect(mensagemDaRecusaDePublicacao(clear, "DELETE")).toContain("the Google calendar no longer exists, or the account lost access to it");
  });
});
