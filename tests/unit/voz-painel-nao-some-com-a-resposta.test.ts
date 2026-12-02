import { describe, expect, it } from "vitest";

import { mesclarRespostaDaChamada, type VoiceCallRow } from "@/hooks/voice/useVoiceCallSession";

const EU = "11111111-1111-4111-8111-111111111111";

function row(over: Partial<VoiceCallRow> = {}): VoiceCallRow {
  return {
    id: "c1",
    contact_id: null,
    direction: "outbound",
    peer_phone: "553198966398",
    status: "ringing",
    end_reason: null,
    started_at: "2026-09-15T13:42:24.000Z",
    answered_at: null,
    owner_user_id: EU,
    created_by: null,
    ...over,
  };
}

describe("mesclarRespostaDaChamada", () => {
  it("poorest answer does not erase the owner that Realtime has already brought", () => {
    const doRealtime = row();
    const answer = { id: "c1", status: "starting" } as unknown as VoiceCallRow;
    const m = mesclarRespostaDaChamada(doRealtime, answer);
    expect(m.owner_user_id).toBe(EU);

    expect(m.status).toBe("ringing");
  });

  it("the answer fills in what Realtime brought null", () => {
    const m = mesclarRespostaDaChamada(row({ created_by: null, contact_id: null }), row({ created_by: EU, contact_id: "k1" }));
    expect(m.created_by).toBe(EU);
    expect(m.contact_id).toBe("k1");
  });

  it("without a Realtime line, or from ANOTHER connection, the answer is valid", () => {
    const answer = row({ id: "c2" });
    expect(mesclarRespostaDaChamada(null, answer)).toBe(answer);
    expect(mesclarRespostaDaChamada(row({ id: "c1" }), answer)).toBe(answer);
  });
});
