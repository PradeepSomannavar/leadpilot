import { describe, expect, it } from "vitest";

import { observedSessionNumber } from "@/lib/channels/number-observado";

const LIA = "551148633324";
const OLD = "553198966398";

describe("Which number is the transport actually answering?", () => {
  it("corrects the number when the device changes — the measured defect", () => {
    expect(
      observedSessionNumber({
        jid: `${LIA}@c.us`,
        statusAoVivo: "WORKING",
        gravado: OLD,
      }),
    ).toBe(LIA);
  });

  it("fills in when there was still nothing — the case that already worked", () => {
    expect(
      observedSessionNumber({ jid: `${LIA}@c.us`, statusAoVivo: "WORKING", gravado: null }),
    ).toBe(LIA);
  });

  it("OUT of WORKING does not record: `me` is the one from the last successful pairing", () => {
    for (const status of ["FAILED", "STOPPED", "STARTING", "SCAN_QR_CODE"]) {
      expect(
        observedSessionNumber({ jid: `${OLD}@c.us`, statusAoVivo: status, gravado: LIA }),
      ).toBe(LIA);
    }
  });

  it("absent status also does not record — without observation there is nothing to say", () => {
    expect(
      observedSessionNumber({ jid: `${OLD}@c.us`, statusAoVivo: null, gravado: LIA }),
    ).toBe(LIA);
  });

  it("without jid keeps what is recorded", () => {
    expect(
      observedSessionNumber({ jid: null, statusAoVivo: "WORKING", gravado: LIA }),
    ).toBe(LIA);
  });

  it("jid without local part does not DELETE the number that the screen already showed", () => {
    expect(
      observedSessionNumber({ jid: "@c.us", statusAoVivo: "WORKING", gravado: LIA }),
    ).toBe(LIA);
  });

  it("accepts lowercase status — vocabulary comes from transport", () => {
    expect(
      observedSessionNumber({ jid: `${LIA}@c.us`, statusAoVivo: "working", gravado: OLD }),
    ).toBe(LIA);
  });
});

describe("the call site — saving the function is not enough if the route does not use it", () => {
  it("the connection health route calls the function, and does not write the jid to the hand", async () => {
    const { readFileSync } = await import("node:fs");
    const source = readFileSync("app/api/v1/channel-sessions/[id]/route.ts", "utf-8");
    expect(source).toContain("observedSessionNumber({");

    expect(source).not.toMatch(/if\s*\(jid\s*&&\s*!phoneNumber\)/);
  });
});
