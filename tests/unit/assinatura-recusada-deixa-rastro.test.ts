import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const ROUTE = path.resolve(__dirname, "../../app/api/v1/webhooks/_entrada-do-canal.ts");

function source(): string {
  return fs.readFileSync(ROUTE, "utf8");
}


function where(text: string, agulha: string | RegExp): number {
  if (typeof agulha === "string") return text.indexOf(agulha);
  return text.search(agulha);
}

describe("the refusal by signature is archived and logged", () => {
  it("the file is opened BEFORE the signing conference", () => {

    const s = source();
    const opening = where(s, "await abrirArquivoDoWebhook(");
    const check = where(s, "if (!verifyInboundWebhookSignature(");
    expect(opening).toBeGreaterThan(-1);
    expect(check).toBeGreaterThan(-1);
    expect(
      opening,
      "a conferência de assinatura voltou a acontecer antes do arquivo: a recusa sai sem rastro",
    ).toBeLessThan(check);
  });

  it("invalid signature branch writes `valid_signature: false`", () => {


    const s = source();
    const block = s.slice(
      where(s, "if (!verifyInboundWebhookSignature("),
      where(s, 'return fail("unauthorized", "bad_signature"'),
    );
    expect(block).toMatch(/fecharArquivoDoWebhook\(/);
    expect(block).toMatch(/validSignature:\s*false/);
    expect(block).toMatch(/erro:\s*"bad_signature"/);
  });

  it("and leaves a log line, which is where the operator looks first", () => {
    const s = source();
    const start = where(s, 'logger.warn("[webhook-canal] assinatura recusada"');
    expect(start, "a recusa por assinatura não loga nada").toBeGreaterThan(-1);
    const object = s.slice(start, s.indexOf("});", start) + 3);

    expect(object).toMatch(/channel_session_id:/);
    expect(object).toMatch(/organization_id:/);


    expect(object).not.toMatch(/rawBody/);
  });
});

describe("the other side: GOOD signature cannot be marked as invalid", () => {
  it("event from another account closes with `validSignature: true`", () => {
    const s = source();
    const block = s.slice(
      where(s, "await inboundPayloadBelongsToSession("),
      where(s, 'reason: "evento_de_outra_conta" }, { requestId })'),
    );
    expect(block).toMatch(/validSignature:\s*true/);
    expect(block).toMatch(/erro:\s*"evento_de_outra_conta"/);
  });

  it("every output path after the file closes it", () => {


    const s = source();
    const afterOfFile = s.slice(where(s, "await abrirArquivoDoWebhook("));
    const deliveries = (afterOfFile.match(/return ok\(\{ status: "accepted" \}/g) ?? []).length;
    const exits = (afterOfFile.match(/return (fail|ok)\(/g) ?? []).length - deliveries;
    const fechamentos = (afterOfFile.match(/await fecharArquivoDoWebhook\(/g) ?? []).length;
    expect(exits).toBeGreaterThan(0);
    expect(
      fechamentos,
      `${exits} saídas depois do arquivo e só ${fechamentos} fechamentos: alguma linha fica 'received' para sempre`,
    ).toBe(exits);
  });

  it("the output that responds before processing delivers the line to processing after", () => {


    const s = source();
    const afterOfFile = s.slice(where(s, "await abrirArquivoDoWebhook("));
    const delivery = where(afterOfFile, 'return ok({ status: "accepted" }');
    const appointment = where(afterOfFile, /(?:agendar|schedule)\(async \(\) => \{\s*await processarDepoisDaResposta\(/);
    expect(delivery, "a saída que responde antes sumiu — o caso de cima deixou de vigiá-la").toBeGreaterThan(-1);
    expect(appointment).toBeGreaterThan(-1);
    expect(appointment).toBeLessThan(delivery);
  });
});

describe("both channel inputs go through the SAME path", () => {
  it.each([
    "../../app/api/v1/webhooks/channel/[token]/route.ts",
    "../../app/api/v1/webhooks/canal-da-instalacao/route.ts",
  ])(
    "%s delivers to processEntradaDoCanal, without checking signature on your own in the middle",
    (rel) => {
      const source = fs.readFileSync(path.resolve(__dirname, rel), "utf8");
      expect(source).toMatch(/return processarEntradaDoCanal\(admin,/);
      expect(source).not.toMatch(
        /\b(handleInboundWebhook|abrirArquivoDoWebhook|verifyInboundWebhookSignature)\(/,
      );
    },
  );
});
