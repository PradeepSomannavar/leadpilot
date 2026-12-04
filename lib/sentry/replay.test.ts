import { describe, expect, it, vi } from "vitest";

import {
  integracoesDeReplay,
  limparEventoDeGravacao,
  pararReplayEmRotaComCredencial,
  replayEventSemUrlCrua,
} from "./replay";
import { sentryScrubHooks, urlComCredencial } from "./scrub";

const TOKEN = "convite9f3a1c8b2e4d6a0f";
const HASH = "pkce_7b1e0c9d2a4f";
const INVITATION = `https://crm.exemplo.com/team/accept-invite/${TOKEN}`;
const CONTINUE = `https://crm.exemplo.com/login/continuar?token_hash=${HASH}&type=recovery`;
const COMMON = "https://crm.exemplo.com/app/inbox?aba=minhas";

function withoutCredential(value: unknown): void {
  const text = JSON.stringify(value);
  expect(text).not.toContain(TOKEN);
  expect(text).not.toContain(HASH);
}

describe("URL containing credentials", () => {
  it("Recognizes credentials in paths, query parameters and fragments", () => {
    expect(urlComCredencial(INVITATION)).toBe(true);
    expect(urlComCredencial(CONTINUE)).toBe(true);
    expect(urlComCredencial(`/team/accept-invite/${TOKEN}`)).toBe(true);
    expect(urlComCredencial(`/login/continuar?token_hash=${HASH}`)).toBe(true);
    expect(urlComCredencial(`https://crm.exemplo.com/x#code=${HASH}`)).toBe(true);
  });

  it("Does not flag ordinary pages so Replay keeps recording", () => {
    expect(urlComCredencial(COMMON)).toBe(false);
    expect(urlComCredencial("/app/leads/0b6f1c1e-2a3b-4c5d-8e9f-0a1b2c3d4e5f")).toBe(false);
  });
});

describe("Replay integrations", () => {
  it("Credential-bearing URLs disable Replay", () => {
    const create = vi.fn();
    expect(integracoesDeReplay(INVITATION, create)).toEqual([]);
    expect(integracoesDeReplay(CONTINUE, create)).toEqual([]);
    expect(create).not.toHaveBeenCalled();
  });

  it("Ordinary pages use Replay with recording-event and replay_event scrubbing", () => {
    const createLocal = vi.fn((options: unknown) => ({ name: "Replay", opcoes: options }));
    const output = integracoesDeReplay(COMMON, createLocal);
    expect(createLocal).toHaveBeenCalledWith({ beforeAddRecordingEvent: limparEventoDeGravacao });
    expect(output).toContain(replayEventSemUrlCrua);
  });
});

describe("Stop Replay on credential-bearing routes", () => {
  it("Navigation to credential pages stops Replay; ordinary navigation does not", () => {
    const replay = { stop: vi.fn(async () => {}) };
    pararReplayEmRotaComCredencial("/app/inbox", replay);
    expect(replay.stop).not.toHaveBeenCalled();
    pararReplayEmRotaComCredencial(`/team/accept-invite/${TOKEN}`, replay);
    expect(replay.stop).toHaveBeenCalledTimes(1);
  });
});

describe("Clean recording event (beforeAddRecordingEvent)", () => {
  it("Cleans navigation span and previous-page URLs", () => {
    const event = limparEventoDeGravacao({
      type: 5,
      data: {
        tag: "performanceSpan",
        payload: { op: "navigation.push", description: CONTINUE, data: { previous: INVITATION } },
      },
    });
    withoutCredential(event);
  });

  it("Cleans navigation breadcrumbs recorded in Replay", () => {
    const eventLocal = limparEventoDeGravacao({
      type: 5,
      data: { tag: "breadcrumb", payload: { category: "navigation", data: { from: INVITATION, to: CONTINUE } } },
    });
    withoutCredential(eventLocal);
  });
});

describe("Replay event without raw URL; replay_event bypasses beforeSend", () => {
  it("Cleans URLs, request.url and Referer", () => {
    const eventLocal2 = replayEventSemUrlCrua.processEvent({
      type: "replay_event",
      urls: [INVITATION, CONTINUE],
      request: { url: CONTINUE, headers: { Referer: INVITATION, "User-Agent": "Mozilla/5.0" } },
    });
    withoutCredential(eventLocal2);
    expect(eventLocal2.request?.headers).toMatchObject({ "User-Agent": "Mozilla/5.0" });
  });
});

describe("beforeBreadcrumb", () => {
  it("Cleans navigation from/to also attached to error events", () => {
    withoutCredential(
      sentryScrubHooks.beforeBreadcrumb({ data: { from: INVITATION, to: CONTINUE } }),
    );
  });
});
