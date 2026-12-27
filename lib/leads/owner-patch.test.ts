import { describe, it, expect } from "vitest";

import { resolveOwnerPatch } from "./owner-patch";

describe("resolveOwnerPatch", () => {
  it("human owner: fills user, clears agent, kind='user'", () => {
    expect(resolveOwnerPatch({ owner_user_id: "u-1" })).toEqual({
      ok: true,
      patch: { owner_user_id: "u-1", owner_agent_id: null, owner_kind: "user" },
    });
  });

  it("agent owner: fills agent, clears user, kind='ai'", () => {
    expect(resolveOwnerPatch({ owner_agent_id: "ag-1" })).toEqual({
      ok: true,
      patch: { owner_user_id: null, owner_agent_id: "ag-1", owner_kind: "ai" },
    });
  });

  it("switching agent to human clears agent (otherwise: 23514)", () => {
    expect(resolveOwnerPatch({ owner_user_id: "u-1", owner_agent_id: undefined })).toEqual({
      ok: true,
      patch: { owner_user_id: "u-1", owner_agent_id: null, owner_kind: "user" },
    });
  });

  it("removing owner clears ALL THREE fields", () => {
    for (const input of [{ owner_user_id: null }, { owner_agent_id: null }]) {
      expect(resolveOwnerPatch(input)).toEqual({
        ok: true,
        patch: { owner_user_id: null, owner_agent_id: null, owner_kind: null },
      });
    }
  });

  it("two owners rejected (422 at caller), not left to database", () => {
    expect(resolveOwnerPatch({ owner_user_id: "u-1", owner_agent_id: "ag-1" })).toEqual({
      ok: false,
      reason: "two_owners",
    });
  });

  it("unmentioned owner: null patch leaves columns untouched", () => {
    expect(resolveOwnerPatch({})).toEqual({ ok: true, patch: null });
    expect(resolveOwnerPatch({ owner_user_id: undefined, owner_agent_id: undefined })).toEqual({
      ok: true,
      patch: null,
    });
  });

  it("never returns owner patch without kind (silent drift)", () => {
    const cases: Array<Parameters<typeof resolveOwnerPatch>[0]> = [
      { owner_user_id: "u-1" },
      { owner_agent_id: "ag-1" },
      { owner_user_id: null },
      { owner_agent_id: null },
      { owner_user_id: "u-1", owner_agent_id: null },
      { owner_agent_id: "ag-1", owner_user_id: null },
    ];
    for (const caseValue of cases) {
      const r = resolveOwnerPatch(caseValue);
      expect(r.ok).toBe(true);
      if (!r.ok || !r.patch) continue;
      const hasOwner = r.patch.owner_user_id !== null || r.patch.owner_agent_id !== null;
      expect(hasOwner).toBe(r.patch.owner_kind !== null);

      expect(r.patch.owner_user_id !== null && r.patch.owner_agent_id !== null).toBe(false);
    }
  });
});
