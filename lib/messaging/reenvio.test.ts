import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { reenvioDaMensagem, type MensagemDoReenvio } from "./reenvio";

const NOW = new Date("2026-10-21T12:00:00.000Z");
const minutesAgo = (n: number) => new Date(NOW.getTime() - n * 60_000).toISOString();

function msg(over: Partial<MensagemDoReenvio> = {}): MensagemDoReenvio {
  return {
    organization_id: "org",
    conversation_id: "conv",
    direction: "outbound",
    sent_via: "user",
    sent_by_user_id: "eu",
    type: "text",
    body: "oi",
    status: "failed",
    error_code: "canal_x_error",
    media_storage_path: null,
    metadata: {},
    updated_at: minutesAgo(1),
    ...over,
  };
}

const agent = { userId: "eu", podeReenviarDeOutros: false };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

describe("reenvioDaMensagem", () => {
  it.each([
    ["storage_sign_failed", "seguro"],
    ["channel_disabled", "seguro"],
    ["131047", "seguro"],
    ["131053", "seguro"],
    ["131026", "nenhum"],
    ["131049", "nenhum"],
    ["131056", "nenhum"],
    ["130429", "nenhum"],
    ["368", "nenhum"],
    ["131999", "confirmar"],
    ["channel_archived", "nenhum"],
    ["missing_phone_number", "nenhum"],
    ["pre_go_live", "nenhum"],
    ["pre_go_live_indisponivel", "nenhum"],
    ["compromisso_na_agenda", "nenhum"],
    ["canal_x_error", "confirmar"],
    ["canal_y_error", "confirmar"],
    ["send_timeout", "confirmar"],
    ["codigo_que_ninguem_conhece", "confirmar"],
    [null, "confirmar"],
  ])("failed com %s dá %s", (code, expected) => {
    expect(reenvioDaMensagem(msg({ error_code: code }), agent)).toBe(expected);
  });

  it("queued with reason NEVER chegou to the channel: seguro", () => {
    expect(reenvioDaMensagem(msg({ status: "queued", error_code: null, metadata: { queued_reason: "channel_session_not_working" } }), agent)).toBe("seguro");
  });

  it("queued without reason: in voo até 5 min by the updated_at, after pede confirmaçãthe", () => {
    const base = { status: "queued", error_code: null } as const;
    expect(reenvioDaMensagem(msg({ ...base, updated_at: minutesAgo(4) }), agent)).toBe("nenhum");
    expect(reenvioDaMensagem(msg({ ...base, updated_at: minutesAgo(6) }), agent)).toBe("confirmar");
    expect(reenvioDaMensagem(msg({ ...base, updated_at: null }), agent)).toBe("nenhum");
  });

  it("the relógio é the updated_at, nãthe the created_at", () => {

    const m = { ...msg({ status: "queued", error_code: null, updated_at: minutesAgo(1) }), created_at: minutesAgo(120) };
    expect(reenvioDaMensagem(m, agent)).toBe("nenhum");
  });

  it.each(["sending", "sent", "delivered", "read"])("%s está em voo ou saiu: nenhum", (status) => {
    expect(reenvioDaMensagem(msg({ status, updated_at: minutesAgo(60) }), agent)).toBe("nenhum");
  });

  it("message of outro autor: none for agent, seguro for manager", () => {
    const other = msg({ sent_by_user_id: "colega", error_code: "channel_disabled" });
    expect(reenvioDaMensagem(other, agent)).toBe("nenhum");
    expect(reenvioDaMensagem(other, { userId: "eu", podeReenviarDeOutros: true })).toBe("seguro");
  });

  it.each(["ai", "automation", "system", "external_device"] as const)("sent_via=%s: nenhum", (via) => {
    expect(reenvioDaMensagem(msg({ sent_via: via, error_code: "channel_disabled" }), { userId: "eu", podeReenviarDeOutros: true })).toBe("nenhum");
  });

  it("recebida: none", () => {
    expect(reenvioDaMensagem(msg({ direction: "inbound" }), agent)).toBe("nenhum");
  });

  it("míday: só the of the Storage and nãthe expirada", () => {
    const media = { type: "image", body: null, error_code: "channel_disabled" };
    expect(reenvioDaMensagem(msg({ ...media, media_storage_path: "org/conv/a.jpg" }), agent)).toBe("seguro");
    expect(reenvioDaMensagem(msg({ ...media, media_storage_path: null }), agent)).toBe("nenhum");
    expect(reenvioDaMensagem(msg({ ...media, media_storage_path: "org/conv/a.jpg", metadata: { media_status: "expired" } }), agent)).toBe("nenhum");
  });

  it("míday fora of the pasta of the conversation (ex.: PDF of proposta, `${orgId}/${propostaId}.pdf`): none, porque the envio the recusaria", () => {
    const media = { type: "document", body: null, error_code: "channel_disabled" };
    expect(reenvioDaMensagem(msg({ ...media, media_storage_path: "org/proposta-1.pdf" }), agent)).toBe("nenhum");
    expect(reenvioDaMensagem(msg({ ...media, media_storage_path: "org/outra-conv/a.pdf" }), agent)).toBe("nenhum");
    expect(reenvioDaMensagem(msg({ ...media, media_storage_path: "org/conv/a.pdf" }), agent)).toBe("seguro");
  });

  it.each(["template", "contact", "location"])("tipo %s: nenhum", (type) => {
    expect(reenvioDaMensagem(msg({ type, error_code: "channel_disabled" }), agent)).toBe("nenhum");
  });

  it("texto vazio: none", () => {
    expect(reenvioDaMensagem(msg({ body: null, error_code: "channel_disabled" }), agent)).toBe("nenhum");
  });

  it("without saber quem lê: none", () => {
    expect(reenvioDaMensagem(msg({ error_code: "channel_disabled" }), { userId: null, podeReenviarDeOutros: false })).toBe("nenhum");
  });
});
