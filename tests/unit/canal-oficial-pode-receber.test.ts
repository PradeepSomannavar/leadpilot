import { describe, expect, it } from "vitest";

import { metaPodeReceber } from "@/lib/channels/meta/webhook";

describe("metaCanReceive — both halves, never one", () => {
  it("with both secrets: you can receive", () => {
    expect(metaPodeReceber({ META_WEBHOOK_VERIFY_TOKEN: "vt", META_APP_SECRET: "as" })).toBe(true);
  });

  it("ONLY the verify token: CANNOT — the handshake passes and the message dies in 401", () => {

    expect(metaPodeReceber({ META_WEBHOOK_VERIFY_TOKEN: "vt" })).toBe(false);
  });

  it("ONLY the secret app: cannot — without verify token the webhook is not even accepted", () => {
    expect(metaPodeReceber({ META_APP_SECRET: "as" })).toBe(false);
  });

  it("neither: it is the state of every newly installed installation", () => {
    expect(metaPodeReceber({})).toBe(false);
  });

  it.each([
    ["string vazia", ""],
    ["só espaços", "   "],
  ])("%s is missing, not configured — the .env is born with `CHAVE=`", (name, value) => {
    expect(metaPodeReceber({ META_WEBHOOK_VERIFY_TOKEN: value, META_APP_SECRET: "as" })).toBe(false);
    expect(metaPodeReceber({ META_WEBHOOK_VERIFY_TOKEN: "vt", META_APP_SECRET: value })).toBe(false);
  });
});
