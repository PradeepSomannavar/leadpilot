import fs from "node:fs";
import path from "node:path";

import { describe, expect, it, vi } from "vitest";

import { loadInboundBodyForJob } from "@/lib/agent-engine/agent/inbound-turn";
import type { Queryable } from "@/lib/agent-engine/queue/queue";

function pool(rows: { body: string | null }[]) {
  const query = vi.fn().mockResolvedValue({ rows });
  return { db: { query } as unknown as Queryable, query };
}

describe("the canonical line is read by the job id", () => {
  it("cuts by organization, conversation, id AND direction — in that order of parameters", async () => {
    const { db, query } = pool([{ body: "Quero marcar com a Drª Mara." }]);
    const body = await loadInboundBodyForJob(db, {
      tenantId: "org-1",
      conversationId: "conv-1",
      inboundMessageId: "msg-1",
    });

    expect(body).toBe("Quero marcar com a Drª Mara.");
    const [sql, params] = query.mock.calls[0]!;
    expect(sql).toMatch(/organization_id\s*=\s*\$1/);
    expect(sql).toMatch(/conversation_id\s*=\s*\$2/);
    expect(sql).toMatch(/\bid\s*=\s*\$3/);
    expect(sql).toMatch(/direction\s*=\s*'inbound'/);
    expect(params).toEqual(["org-1", "conv-1", "msg-1"]);
  });

  it("line that exists with NULL body is empty text, not absence", async () => {
    const { db } = pool([{ body: null }]);
    await expect(
      loadInboundBodyForJob(db, { tenantId: "o", conversationId: "c", inboundMessageId: "m" }),
    ).resolves.toBe("");
  });

  it("without any line returns null — and that is what authorizes the fallback", async () => {
    const { db } = pool([]);
    await expect(
      loadInboundBodyForJob(db, { tenantId: "o", conversationId: "c", inboundMessageId: "m" }),
    ).resolves.toBeNull();
  });
});

const SOURCE = fs.readFileSync(
  path.join(process.cwd(), "lib/agent-engine/agent/inbound-turn.ts"),
  "utf8",
);

describe("wiring — the id leaves the payload and arrives at the turn signal", () => {
  it("o handler de inbound_turn repassa payload.inbound_message_id", () => {


    expect(SOURCE).toMatch(/inboundMessageId:\s*payload\.inbound_message_id/);
  });

  it("the message that the turn RESPONDS to is the canonical line, not the last one in the history", () => {
    expect(SOURCE).toMatch(
      /const mensagemDoJob =\s*currentInboundText \?\? latestInboundSignal\(/,
    );
  });

  it("the opening receives the canonical text when it exists", () => {
    expect(SOURCE).toMatch(/\.\.\.\(currentInboundText !== null \? \{ currentInboundText \} : \{\}\)/);
  });
});
