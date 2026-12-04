// @vitest-environment node
import * as Sentry from "@sentry/nextjs";
import { describe, expect, it } from "vitest";

import { opcoesDePrivacidade } from "./privacidade";
import { sentryScrubHooks } from "./scrub";

const TOKEN = "wht_9f3a1c8b2e4d6a0f";
const EMAIL = "joao.titular@exemplo.com";
const CPF = "123.456.789-09";
const PHONE = "(11) 98765-4321";
const IP = "203.0.113.77";
const SUBSCRIPTION = "ASSINATURA9";
const COOKIE = "valor-do-cookie-preferencia";
const BODY = "corpo-da-mensagem-do-paciente";
const URL_WEBHOOK = `https://crm.exemplo.com/api/v1/webhooks/canal-x/${TOKEN}?sig=${SUBSCRIPTION}`;

type Options = Parameters<typeof Sentry.init>[0];

async function envelopeOf(options: Options, trigger: () => void): Promise<string> {
  const sentItems: unknown[] = [];
  Sentry.getCurrentScope().setClient(undefined);
  Sentry.init({
    dsn: "https://chave@o0.ingest.sentry.io/0",
    tracesSampleRate: 1,
    transport: () => ({
      send: async (envelope: unknown) => {
        sentItems.push(envelope);
        return {};
      },
      flush: async () => true,
    }),
    ...options,
  });
  Sentry.withIsolationScope((scope) => {
    scope.setSDKProcessingMetadata({
      normalizedRequest: {
        url: URL_WEBHOOK,
        method: "POST",
        query_string: `sig=${SUBSCRIPTION}`,
        headers: {
          "x-forwarded-for": IP,
          authorization: `Bearer ${TOKEN}`,
          cookie: `preferencia=${COOKIE}`,
          "content-type": "application/json",
        },
        cookies: { preferencia: COOKIE },
        data: JSON.stringify({ texto: BODY, email: EMAIL, cpf: CPF }),
      },
      ipAddress: IP,
    });
    trigger();
  });
  await Sentry.close(2000);
  expect(sentItems.length, "o SDK não entregou envelope nenhum ao transporte").toBeGreaterThan(0);
  return JSON.stringify(sentItems);
}

const errorWithDataOfHolder = () => {
  Sentry.captureException(
    new Error(`falha para ${EMAIL}, cpf ${CPF}, tel ${PHONE} em ${URL_WEBHOOK}`),
  );
};

const spanOfWebhook = () => {
  Sentry.startSpan(
    {
      name: `POST /api/v1/webhooks/canal-x/${TOKEN}`,
      attributes: {
        "sentry.segment.name.source": "url",
        "url.full": URL_WEBHOOK,
        "http.request.header.x-canal-api-key": ["segredo-do-canal"],
      },
    },
    () => undefined,
  );
};

describe("What leaves the VPS, measured in the SDK envelope", () => {
  it("Control: without configuration, holder data LEAVES and the probe detects it", async () => {
    const envelope = await envelopeOf({}, errorWithDataOfHolder);
    expect(envelope).toContain(EMAIL);
    expect(envelope).toContain(TOKEN);
    expect(envelope).toContain(BODY);
    expect(envelope).toContain(COOKIE);
    expect(envelope).toContain(IP);
  });

  it("Error with all four init options contains no holder data or credentials", async () => {
    const envelope = await envelopeOf(opcoesDePrivacidade, errorWithDataOfHolder);
    expect(envelope).toContain("[EMAIL]");
    for (const leak of [EMAIL, CPF, PHONE, TOKEN, SUBSCRIPTION, IP, COOKIE, BODY]) {
      expect(envelope, `vazou ${leak}`).not.toContain(leak);
    }
  });

  it("Webhook span with all four init options contains no token or credential header", async () => {
    const envelope = await envelopeOf(opcoesDePrivacidade, spanOfWebhook);
    expect(envelope).toContain("[TOKEN]");
    expect(envelope).not.toContain(TOKEN);
    expect(envelope).not.toContain(SUBSCRIPTION);
    expect(envelope).not.toContain("segredo-do-canal");
  });

  it("Span control: without beforeSendSpan, the path token leaves", async () => {
    const envelope = await envelopeOf({}, spanOfWebhook);
    expect(envelope).toContain(TOKEN);
  });

  it("Restricted collection alone prevents SDK cookies and IP attachment", async () => {
    const envelope = await envelopeOf(
      { dataCollection: opcoesDePrivacidade.dataCollection },
      errorWithDataOfHolder,
    );
    expect(envelope).toContain(EMAIL);
    expect(envelope).not.toContain(COOKIE);
    expect(envelope).not.toContain(IP);
  });

  it("Scrubbing alone with broad default collection removes body, cookies and IP", async () => {
    const envelope = await envelopeOf(sentryScrubHooks, errorWithDataOfHolder);
    for (const leakLocal of [BODY, COOKIE, IP, EMAIL, TOKEN]) {
      expect(envelope, `vazou ${leakLocal}`).not.toContain(leakLocal);
    }
  });
});
