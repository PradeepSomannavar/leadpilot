import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const INGEST = readFileSync("lib/channels/zernio/ingest.ts", "utf8");
const WORKER = readFileSync("workers/media-persist-worker.ts", "utf8");
const TYPES = readFileSync("lib/channels/types.ts", "utf8");

describe("link 1 — the URL is written where the worker looks for it", () => {
  it("writes `media_url` from first attachment", () => {
    expect(INGEST).toMatch(/media_url: primeiro\.url/);
  });

  it("and only when THERE IS an attachment with a url — text message does not have an empty field", () => {
    expect(INGEST).toMatch(/temAnexo && primeiro\?\.url/);
  });

  it("also keep mime as a TIP, not as truth", () => {


    expect(INGEST).toMatch(/media_mime: mimeDoAnexo\(primeiro\.type\)/);
  });
});

describe("link 2 — someone wakes up the worker", () => {
  it("emits `media.persist_requested`", () => {
    expect(INGEST).toMatch(/p_event_type: "media\.persist_requested"/);
  });

  it("with the SAME payload as the other channel — the consumer is one", () => {

    expect(INGEST).toMatch(/p_payload: \{ message_id: messageId, conversation_id: conversationId \}/);
  });

  it("in BOTH insertion paths — known thread and anchor", () => {
    const calls = [...INGEST.matchAll(/await pedirPersistenciaDaMidia\(/g)];
    expect(calls.length, "faltou o pedido em um dos caminhos").toBe(3);
  });

  it("DO NOT ask for persistence for message without attachment", () => {


    expect(INGEST).toMatch(/if \(msg\.attachments\[0\]\?\.url\)/);
  });

  it("emit failure DOES NOT knock down the intake", () => {


    expect(INGEST).toMatch(/logger\.warn\("\[zernio\] emit media\.persist_requested falhou"/);
  });
});

describe("link 3 — the CHANNEL is the one who downloads, not a fixed function", () => {
  it("seam declares `fetchInboundMedia`, WITH tenant scope", () => {
    expect(TYPES).toMatch(/fetchInboundMedia\?\(input: ChannelTenantScope & \{/);
  });

  it("the worker dispatches via the adapter", () => {
    expect(WORKER).toMatch(/await adapter\.fetchInboundMedia\(\{/);
  });

  it("and NO longer calls the function of a single channel", () => {
    expect(WORKER, "o worker voltou a chamar o transporte fixo").not.toMatch(
      /await fetchWahaMedia\(|= fetchWahaMedia\(/,
    );
  });

  it("asks for the session to resolve WHO downloads", () => {


    expect(WORKER).toMatch(/channel_session_id/);
    expect(WORKER).toMatch(/CHANNEL_SESSION_REF_COLUMNS/);
  });

  it("channel that doesn't know how to download is SKIPED, not marked as failed", () => {


    expect(WORKER).toMatch(/status: "skipped", detail: "canal_sem_midia_de_entrada"/);
  });

  it("the worker does not name any provider", () => {
    expect(WORKER, "o worker está decidindo por provider").not.toMatch(
      /"waha"|"zernio"|"meta_cloud"/,
    );
  });
});

describe("what each channel does with the URL", () => {
  it("the intermediary signs with Bearer — his URL is authenticated", () => {
    const z = readFileSync("lib/channels/adapters/zernio.ts", "utf8");
    expect(z).toMatch(/zernioMediaFetchInit\(creds\.apiKey\)/);
  });

  it("and the `content-type` of the answer rules over the webhook tip", () => {
    const z = readFileSync("lib/channels/adapters/zernio.ts", "utf8");
    expect(z).toMatch(/res\.headers\.get\("content-type"\)/);
  });

  it("the QR channel delegates what already existed — identical behavior", () => {


    const w = readFileSync("lib/channels/adapters/waha.ts", "utf8");
    expect(w).toMatch(/return fetchWahaMedia\(input\.url, input\.hintMime \?\? null\)/);
  });

  it("they both return the SAME type, reused and not redefined", () => {


    expect(TYPES).toMatch(/\}\): Promise<FetchedMedia>;/);
  });
});
