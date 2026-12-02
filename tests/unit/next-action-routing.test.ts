import { describe, expect, it } from "vitest";

import { roteiaProximasAcoes, type EstadoDoContato } from "@/lib/leads/next-action";
import type { LeadCandidate } from "@/lib/leads/active-lead";

const ORG = "00000000-0000-4000-8000-000000000001";
const CONTACT = "00000000-0000-4000-8000-0000000000c1";
const OTHER_CONTACT = "00000000-0000-4000-8000-0000000000c2";
const PIPE = "00000000-0000-4000-8000-0000000000a1";
const PIPE_B = "00000000-0000-4000-8000-0000000000b1";

type Cand = LeadCandidate & { contact_id: string | null };

function lead(id: string, over: Partial<Cand> = {}): Cand {
  return {
    id,
    organization_id: ORG,
    pipeline_id: PIPE,
    status: "open",
    last_activity_at: "2026-07-20T10:00:00Z",
    created_at: "2026-07-01T10:00:00Z",
    contact_id: CONTACT,
    ...over,
  };
}

const proposal: EstadoDoContato = {
  contact_id: CONTACT,
  next_action: "ligar para o Carlos amanhã",
  next_action_seq: 7,
  updated_at: "2026-07-24T19:48:12Z",
};

describe("next action routing (contact → deal)", () => {
  it("a single open business receives the proposal", () => {
    const { porLead: map } = roteiaProximasAcoes([proposal], [lead("L1")]);
    expect(map.get("L1")?.label).toBe("ligar para o Carlos amanhã");
    expect(map.size).toBe(1);
  });

  it("two ambiguous deals: does not appear in any, BUT warns", () => {
    const { porLead: map, ambiguas } = roteiaProximasAcoes(
      [proposal],
      [lead("L1"), lead("L2")],
    );
    expect(map.size).toBe(0);
    expect(ambiguas).toHaveLength(1);
    expect(ambiguas[0]!.contact_id).toBe(CONTACT);
    expect(ambiguas[0]!.candidateIds.sort()).toEqual(["L1", "L2"]);
  });

  it("without an open business DOES NOT enter the ambiguous list", () => {


    const { porLead: map, ambiguas } = roteiaProximasAcoes(
      [proposal],
      [lead("L1", { status: "won" })],
    );
    expect(map.size).toBe(0);
    expect(ambiguas).toHaveLength(0);
  });

  it("two open with different activities: go to the most recent", () => {
    const { porLead: map } = roteiaProximasAcoes(
      [proposal],
      [lead("L1"), lead("L2", { last_activity_at: "2026-07-24T10:00:00Z" })],
    );
    expect(map.get("L2")?.label).toBe("ligar para o Carlos amanhã");
    expect(map.has("L1")).toBe(false);
  });

  it("the list needs to come from the ORG, not from the pipeline open on the screen", () => {
    const pipeline = [lead("L1")];
    expect(roteiaProximasAcoes([proposal], pipeline).porLead.size).toBe(1);

    const orgEntire = [lead("L1"), lead("L2", { pipeline_id: PIPE_B })];
    expect(roteiaProximasAcoes([proposal], orgEntire).porLead.size).toBe(0);
  });

  it("closed business does not receive proposal", () => {
    const { porLead: map } = roteiaProximasAcoes([proposal], [lead("L1", { status: "won" })]);
    expect(map.size).toBe(0);
  });

  it("empty proposal or just spaces does not become a slot", () => {
    for (const text of ["", "   ", null]) {
      const { porLead: map } = roteiaProximasAcoes(
        [{ ...proposal, next_action: text }],
        [lead("L1")],
      );
      expect(map.size).toBe(0);
    }
  });

  it("state of one contact does not leak to another's business", () => {
    const { porLead: map } = roteiaProximasAcoes(
      [proposal],
      [lead("L1", { contact_id: OTHER_CONTACT })],
    );
    expect(map.size).toBe(0);
  });

  it("contactless lead is ignored without breaking the rest", () => {
    const { porLead: map } = roteiaProximasAcoes(
      [proposal],
      [lead("L0", { contact_id: null }), lead("L1")],
    );
    expect(map.get("L1")?.label).toBe("ligar para o Carlos amanhã");
  });

  it("the IDENTITY of the proposal travels with it, not the text — the lock compares it", () => {
    const { porLead: map } = roteiaProximasAcoes([proposal], [lead("L1")]);
    expect(map.get("L1")?.seq).toBe(7);
    expect(map.get("L1")?.proposed_at).toBe("2026-07-24T19:48:12Z");
  });
});
