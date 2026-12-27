import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SOURCE = readFileSync(join(process.cwd(), "app/api/v1/messages/_handler.ts"), "utf8");

describe("sending model via message handler", () => {
  it("every call to sendTemplateForSession passes the conversation connection", () => {
    const calls = SOURCE.split("sendTemplateForSession(").slice(1).map((excerpt) => excerpt.split("});")[0]);
    expect(calls.length).toBeGreaterThan(0);
    for (const body of calls) expect(body).toMatch(/channelSessionId:/);
  });
});
