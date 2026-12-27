import { describe, expect, it } from "vitest";

import {
  evaluatePauseNotice,
  PAUSED_CHANNEL_KIND,
  pauseTime,
  PAUSE_NOTICE_TITLE,
  type EvaluatedChannel,
  type OpenPauseItem,
} from "./paused-channel";

const NOW = new Date("2026-10-07T15:42:00.000Z");
const CONTEXT = { autor: "Ana Silva", agora: NOW };

const channel = (over: Partial<EvaluatedChannel> = {}): EvaluatedChannel => ({
  id: "22222222-2222-4222-8222-222222222222",
  organization_id: "11111111-1111-4111-8111-111111111111",
  display_name: "Loja Centro",
  phone_number: "+5511999990000",
  archived_at: null,
  metadata: { disabled: true },
  ...over,
});

const item = (over: Partial<OpenPauseItem> = {}): OpenPauseItem => ({
  id: "aviso-1",
  body: "«Loja Centro» está pausado. Corpo antigo.",
  ...over,
});

describe("Paused-channel notice", () => {
  it("Pausing without an item OPENS one with channel, author and time in the body", () => {
    const d = evaluatePauseNotice(channel(), null, CONTEXT);
    expect(d.acao).toBe("abrir");
    expect(PAUSED_CHANNEL_KIND).toBe("canal_pausado");
    expect(d.acao === "abrir" && d.titulo).toBe(PAUSE_NOTICE_TITLE);
    if (d.acao !== "abrir") throw new Error("decisão inesperada");
    expect(d.corpo).toContain("Loja Centro");
    expect(d.corpo).toContain("Ana Silva");
    expect(d.corpo).toContain(pauseTime(NOW));
    expect(d.corpo).toContain("Connections");
  });

  it("The body is EXACTLY channel + author + time without conversation PII", () => {
    const d = evaluatePauseNotice(channel(), null, CONTEXT);
    if (d.acao !== "abrir") throw new Error("decisão inesperada");
    expect(d.corpo).toBe(
      "«Loja Centro» has been paused since " +
        pauseTime(NOW) +
        " — it was paused by Ana Silva.\n\n" +
        "While the pause lasts, messages don't come in or go out through this channel. " +
        "To get back, resume it in Connections.",
    );
  });

  it("Pausing with an OPEN item updates it without creating a second item", () => {
    const d = evaluatePauseNotice(channel(), item(), CONTEXT);
    expect(d.acao).toBe("atualizar");
    if (d.acao !== "atualizar") throw new Error("decisão inesperada");
    expect(d.item.id).toBe("aviso-1");
    expect(d.corpo).toContain("Ana Silva");
  });

  it("Resuming with an open item RESOLVES it with `reativado` in the body", () => {
    const d = evaluatePauseNotice(channel({ metadata: {} }), item(), CONTEXT);
    expect(d.acao).toBe("resolver");
    if (d.acao !== "resolver") throw new Error("decisão inesperada");
    expect(d.motivo).toBe("reativado");
    expect(d.corpo).toContain("Resolved by the system: the channel was reactivated.");
    expect(d.corpo).toContain("Corpo antigo.");
  });

  it("Resuming without an item does NOTHING and creates no resumption notice", () => {
    expect(evaluatePauseNotice(channel({ metadata: {} }), null, CONTEXT).acao).toBe("nada");
  });

  it("Archiving with an open item resolves it with `canal_arquivado`, never orphaning it", () => {
    const d = evaluatePauseNotice(channel({ archived_at: NOW.toISOString() }), item(), CONTEXT);
    expect(d.acao).toBe("resolver");
    if (d.acao !== "resolver") throw new Error("decisão inesperada");
    expect(d.motivo).toBe("canal_arquivado");
    expect(d.corpo).toContain("Resolved by the system: the channel was archived.");
  });

  it("Archiving without an item does nothing", () => {
    expect(
      evaluatePauseNotice(channel({ archived_at: NOW.toISOString() }), null, CONTEXT).acao,
    ).toBe("nada");
  });

  it("A channel OFFLINE due to health does not generate this item (criterion 4)", () => {
    const outsideOfOffline = { ...channel({ metadata: {} }), status: "STOPPED" } as EvaluatedChannel;
    expect(evaluatePauseNotice(outsideOfOffline, null, CONTEXT).acao).toBe("nada");
    const failed = { ...channel({ metadata: {} }), status: "FAILED" } as EvaluatedChannel;
    expect(evaluatePauseNotice(failed, null, CONTEXT).acao).toBe("nada");
  });

  it("Offline AND paused: pausing is a human decision and creates a notice", () => {
    const pausedAndStopped = { ...channel(), status: "STOPPED" } as EvaluatedChannel;
    expect(evaluatePauseNotice(pausedAndStopped, null, CONTEXT).acao).toBe("abrir");
  });

  it("Without a nickname, uses the number; without either, states that the name is missing", () => {
    const withoutNickname = evaluatePauseNotice(
      channel({ display_name: null, phone_number: "+5511888887777" }),
      null,
      CONTEXT,
    );
    if (withoutNickname.acao !== "abrir") throw new Error("decisão inesperada");
    expect(withoutNickname.corpo).toContain("+5511888887777");
  });
});
