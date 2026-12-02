import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { AGENT_TOOL_DEFS } from "@/lib/agent-engine/agent/inbound-turn";

const SOURCE = readFileSync(join(process.cwd(), "lib/agent-engine/agent/inbound-turn.ts"), "utf8");
const bodySend = (() => {
  const i = SOURCE.indexOf("send_message: tool({");
  const j = SOURCE.indexOf("update_lead_state: tool({", i);
  expect(i).toBeGreaterThan(-1);
  expect(j).toBeGreaterThan(i);
  return SOURCE.slice(i, j);
})();

describe("send_message takes the product photo", () => {
  it("the model sees the product_code field, optional", () => {
    const schema = AGENT_TOOL_DEFS.send_message.inputSchema;
    expect(schema.safeParse({ body: "oi" }).success).toBe(true);
    expect(schema.safeParse({ body: "oi", produto_codigo: "IP15" }).data).toEqual({
      body: "oi",
      produto_codigo: "IP15",
    });
  });

  it("the photos are prepared BEFORE the chain (outside the lock) and the wrong code comes back without sending", () => {
    const prepare = bodySend.indexOf("prepararFotosDoProduto(");
    const chain = bodySend.indexOf("runBeforeSend(beforeSendArgs)");
    expect(prepare).toBeGreaterThan(-1);
    expect(chain).toBeGreaterThan(-1);
    expect(prepare).toBeLessThan(chain);
  });

  it("the photo comes from INSIDE the `send` of the guardrail, with the body that the jail approved", () => {
    const send = bodySend.slice(bodySend.indexOf("send: (finalBody: string) =>"));
    expect(send).toMatch(/enviarComFotos\(\s*finalBody,/);
    expect(send).toContain("anexoDoMaterial !== null ? [anexoDoMaterial] : fotosDoProduto");
  });
});
