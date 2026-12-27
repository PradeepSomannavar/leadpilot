import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const COMPOSES = ["docker-compose.prod.yml", "docker-compose.yml", "docker-compose.local.yml"];


function eventsOf(file: string): string[] {
  const row =
    readFileSync(file, "utf8")
      .split("\n")
      .find((l) => l.includes("WHATSAPP_HOOK_EVENTS")) ?? "";
  return (row.split('"')[1] ?? "").split(",").map((e) => e.trim()).filter(Boolean);
}

describe("subscription to channel events via QR", () => {
  for (const file of COMPOSES) {
    const row =
      readFileSync(file, "utf8")
        .split("\n")
        .find((l) => l.includes("WHATSAPP_HOOK_EVENTS")) ?? "";

    it(`${file}: signs \`message.any\``, () => {


      expect(row).toContain("message.any");
    });

    it(`${file}: DOES NOT sign \`message\` alone`, () => {
      const events = (row.split('"')[1] ?? "").split(",").map((e) => e.trim());
      expect(events, "`message` voltou — dobra o arquivo sem trazer mensagem nova").not.toContain(
        "message",
      );
    });

    it(`${file}: other events continue`, () => {
      for (const e of ["message.ack", "message.edited", "message.revoked", "session.status", "state.change"]) {
        expect(row, `sumiu ${e}`).toContain(e);
      }
    });
  }
});

describe("the three composes subscribe to the same channel events via QR", () => {
  it("everyone signs `message.reaction` (without it the reaction never arrives)", () => {
    for (const file of COMPOSES) {
      expect(
        eventsOf(file),
        `${file} não assina message.reaction — a reação do cliente não chega`,
      ).toContain("message.reaction");
    }
  });

  it("the list of events is IDENTICAL in all three (the divergence turns red)", () => {
    const referencia = eventsOf(COMPOSES[0]!);
    for (const file of COMPOSES) {
      expect(
        eventsOf(file),
        `${file} divergiu do ${COMPOSES[0]} — a instalação que sobe este compose não vê os mesmos eventos`,
      ).toEqual(referencia);
    }
  });
});
