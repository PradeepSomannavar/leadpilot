import { describe, expect, it } from "vitest";

import {
  caseSnapshot,
  type ConversationUtterance,
} from "@/lib/agent-engine/agent/case-conversation/contexto";
import { snapshotUtterances } from "@/lib/agent-engine/agent/case-conversation/leitura";

const OPEN_IN = "2026-11-04T12:00:00.000Z";


const HISTORY = [
  { direction: "inbound", body: "oi, bom dia", sent_at: "2026-11-04T09:10:00-03:00" },
  { direction: "outbound", body: "bom dia! como posso ajudar?", sent_at: "2026-11-04T09:11:30-03:00" },
  { direction: "inbound", body: "quero remarcar", sent_at: "2026-11-04T10:42:00-03:00" },
];

function when(speeches: ConversationUtterance[]): string[] {
  return speeches.map((f) => f.quando);
}

describe("frozen speeches in the human case carry the time of each speech", () => {
  it("WRITING records the stamp of each message, not just the text", () => {
    const snapshot = caseSnapshot("Ana", HISTORY);
    const speeches = snapshot.last_messages as Array<Record<string, unknown>>;
    expect(speeches.map((f) => f.sent_at)).toEqual(HISTORY.map((m) => m.sent_at));
  });

  it("round trip: what the shift records is what the screen shows", () => {
    const snapshot = caseSnapshot("Ana", HISTORY);
    expect(when(snapshotUtterances(snapshot, OPEN_IN))).toEqual([
      "2026-11-04T12:10:00.000Z",
      "2026-11-04T12:11:30.000Z",
      "2026-11-04T13:42:00.000Z",
    ]);
  });

  it("READING accepts the driver form (`Date`), not just the jsonb form (string)", () => {
    const snapshot = {
      last_messages: [
        {
          direction: "inbound",
          body: "oi",

          sent_at: new Date("2026-11-04T09:10:00-03:00"),
        },
      ],
    };
    expect(when(snapshotUtterances(snapshot, OPEN_IN))).toEqual(["2026-11-04T12:10:00.000Z"]);
  });

  it("OLD snapshot (no stamp) and unreadable time fall on `abertoEm`, never on `NaN`", () => {
    expect(
      when(snapshotUtterances({ last_messages: [{ direction: "inbound", body: "oi" }] }, OPEN_IN)),
    ).toEqual([OPEN_IN]);
    expect(
      when(
        snapshotUtterances(
          { last_messages: [{ direction: "inbound", body: "oi", sent_at: "nem data" }] },
          OPEN_IN,
        ),
      ),
    ).toEqual([OPEN_IN]);
  });
});
