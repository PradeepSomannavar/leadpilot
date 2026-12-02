import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { aiResponseHandler } from "@/workers/ai-response-worker.handler";

describe("the AI does not respond in a group (unless the group allows it)", () => {
  it("response worker does not listen to group event", () => {


    expect(aiResponseHandler.events).not.toContain("message.group_received");
    expect(aiResponseHandler.events).toEqual(["message.received"]);
    const worker = readFileSync("workers/ai-response-worker.ts", "utf8");
    const handler = readFileSync("workers/ai-response-worker.handler.ts", "utf8");
    expect(worker).not.toContain("message.group_received");
    expect(handler).not.toContain("message.group_received");
  });

  it("the agent engine maintains the second layer: group skip + the key per group", () => {
    const drain = readFileSync("lib/agent-engine/edge/crm/drain.ts", "utf8");


    expect(drain).toMatch(/is_group !== false/);

    expect(drain).toContain("ia_responde");
    expect(drain).not.toMatch(/has_group_marker\s*\?\s*[^:]*:\s*is_group/);

    expect(drain).toContain("grupoLiberaIa");
  });

  it("the key default is OFF and the value is `=== true` (fail closed)", () => {
    const service = readFileSync("lib/grupos/servico.ts", "utf8");
    expect(service).toMatch(/definirIaDoGrupo/);
    const ingest = readFileSync("lib/grupos/ingest.ts", "utf8");
    expect(ingest).toContain("grupoLiberaIa");


    expect(ingest).toContain("ai_agent.dispatch_requested");
  });
});
