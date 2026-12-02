import { describe, it, expect } from "vitest";

import {
  decidirAgenteDoEnrollmentAutomatico,
  resolveAgentForAutomaticTrigger,
  type EnabledFollowupAgent,
  type FollowupGateDb,
} from "./agent-followup-gate";

const ORG = "11111111-1111-1111-1111-111111111111";
const POINTER = "22222222-2222-2222-2222-222222222222";
const NUMBER_A = "aaaa1111-0000-4000-8000-00000000000a";
const NUMBER_B = "bbbb2222-0000-4000-8000-00000000000b";


const AGENT_A = "f0000000-0000-0000-0000-00000000000a";
const AGENT_B = "a0000000-0000-0000-0000-00000000000b";

function fakeDb(agents: EnabledFollowupAgent[]): FollowupGateDb {
  return {
    async loadEnabledPublishedFollowupAgents(orgId) {
      return orgId === ORG ? agents : [];
    },
  };
}

const TWO_NUMBERS = fakeDb([
  { agentId: AGENT_A, pointerIds: [POINTER], channelSessionIds: [NUMBER_A] },
  { agentId: AGENT_B, pointerIds: [POINTER], channelSessionIds: [NUMBER_B] },
]);

describe("#3852 — channel B's agent cannot serve channel A's conversation", () => {
  it("known channel selects its published agent, not lowest UUID", async () => {

    await expect(resolveAgentForAutomaticTrigger(TWO_NUMBERS, ORG, POINTER)).resolves.toBe(AGENT_B);

    await expect(resolveAgentForAutomaticTrigger(TWO_NUMBERS, ORG, POINTER, NUMBER_A)).resolves.toBe(AGENT_A);
    await expect(resolveAgentForAutomaticTrigger(TWO_NUMBERS, ORG, POINTER, NUMBER_B)).resolves.toBe(AGENT_B);
  });

  it("AI flows on channel A receive A's agent, not B's", async () => {
    await expect(decidirAgenteDoEnrollmentAutomatico(TWO_NUMBERS, ORG, POINTER, true, NUMBER_A)).resolves.toEqual({
      agentId: AGENT_A,
      barrado: false,
    });
  });
});

describe("#3852 — default behavior remains unchanged", () => {
  it("omitted parameter preserves lowest-UUID selection across channels", async () => {
    await expect(decidirAgenteDoEnrollmentAutomatico(TWO_NUMBERS, ORG, POINTER, true)).resolves.toEqual({
      agentId: AGENT_B,
      barrado: false,
    });
  });

  it("explicit null also defaults without channel filtering", async () => {
    await expect(decidirAgenteDoEnrollmentAutomatico(TWO_NUMBERS, ORG, POINTER, true, null)).resolves.toEqual({
      agentId: AGENT_B,
      barrado: false,
    });
  });

  it("undeclared-channel legacy agents still compete when channel is absent", async () => {
    const withoutChannel = fakeDb([{ agentId: AGENT_A, pointerIds: [POINTER] }]);
    await expect(decidirAgenteDoEnrollmentAutomatico(withoutChannel, ORG, POINTER, true)).resolves.toEqual({
      agentId: AGENT_A,
      barrado: false,
    });
  });
});

describe("#3852 — known channel without published agents", () => {
  const onlyAB = fakeDb([{ agentId: AGENT_B, pointerIds: [POINTER], channelSessionIds: [NUMBER_B] }]);

  it("AI flows BLOCK rather than borrow another number's agent", async () => {
    await expect(decidirAgenteDoEnrollmentAutomatico(onlyAB, ORG, POINTER, true, NUMBER_A)).resolves.toEqual({
      agentId: null,
      barrado: true,
    });
  });

  it("fixed-text flows continue agentless, never using another number's persona", async () => {
    await expect(decidirAgenteDoEnrollmentAutomatico(onlyAB, ORG, POINTER, false, NUMBER_A)).resolves.toEqual({
      agentId: null,
      barrado: false,
    });
  });

  it("UNKNOWN-channel agents cannot compete for concrete channels", async () => {
    const unknown = fakeDb([{ agentId: AGENT_A, pointerIds: [POINTER], channelSessionIds: [] }]);
    await expect(resolveAgentForAutomaticTrigger(unknown, ORG, POINTER, NUMBER_A)).resolves.toBeNull();

    await expect(resolveAgentForAutomaticTrigger(unknown, ORG, POINTER)).resolves.toBe(AGENT_A);
  });
});
