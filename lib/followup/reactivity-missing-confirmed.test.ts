
import { describe, expect, it } from "vitest";

import {
  applyReactivityEvent,
  type LiveEnrollmentRef,
  type ReactivityAdminClient,
} from "./reactivity";
import type { EnrollmentPatch } from "./engine";
import type { EventRow } from "@/lib/event-log/dispatcher";

const ORG = "11111111-1111-4111-8111-111111111111";
const CONTACT = "22222222-2222-4222-8222-222222222222";
const NOW = "2026-09-18T12:00:00.000Z";

interface Spy {
  eventos: Array<{ event_type: string; enrollment_id: string }>;
  patches: Array<{ id: string; patch: EnrollmentPatch }>;
}

function buildDb(enrollments: LiveEnrollmentRef[]): {
  db: ReactivityAdminClient;
  espiao: Spy;
} {
  const spy: Spy = { eventos: [], patches: [] };

  const db: ReactivityAdminClient = {
    async loadConversationContactId() {
      return CONTACT;
    },
    async loadContactBlocked() {
      return false;
    },
    async loadLiveEnrollmentsForContact(_org, _contact, statuses) {
      const allowed = statuses ?? ["active", "waiting_reply", "paused_handoff"];
      return enrollments.filter((e) => allowed.includes(e.status));
    },
    async insertEnrollmentEvent(event) {
      spy.eventos.push({ event_type: event.event_type, enrollment_id: event.enrollment_id });
      return { inserted: true };
    },
    async updateEnrollment(id, _org, patch) {
      spy.patches.push({ id, patch });
    },
    async agoraNoBanco() {
      return NOW;
    },
  };

  return { db, espiao: spy };
}

function enrollment(over: Partial<LiveEnrollmentRef> = {}): LiveEnrollmentRef {
  return {
    id: "enr-falta",
    status: "waiting_reply",
    current_node_id: "w1",
    steps_taken: 1,
    pointer_id: "ptr-falta",
    handoff_policy: "pause",
    trigger_config: null,
    ...over,
  };
}

function eventOfInbound(): EventRow {
  return {
    id: "33333333-3333-4333-8333-333333333333",
    organization_id: ORG,
    event_type: "message.received",
    entity_kind: "message",
    entity_id: null,
    payload: { contact_id: CONTACT, direction: "inbound" },
    metadata: {},
    consumed_by: [],
    attempts: 0,
  };
}


const MISSING_WITHOUT_O_FIELD = { kind: "appointment_no_show", params: {} };

describe("reactivity — confirmed no-shows cancel on reply", () => {
  it("legacy configs without field cancel waits", async () => {
    const { db, espiao: spyLocal } = buildDb([
      enrollment({ status: "waiting_reply", trigger_config: MISSING_WITHOUT_O_FIELD }),
    ]);

    const s = await applyReactivityEvent(db, () => new Date(NOW), eventOfInbound());

    expect(s.reacted).toBe(1);
    expect(spyLocal.eventos.map((e) => e.event_type)).toContain("reactivity_replied");
    expect(spyLocal.patches[0]?.patch.status).toBe("cancelled");
    expect(spyLocal.patches[0]?.patch.outcome).toBe("replied");
    expect(spyLocal.patches[0]?.patch.cancel_reason).toBe("cancel_on_reply");
  });

  it("applies to active timer touches, not only waiting_reply", async () => {
    const { db, espiao: spyLocal2 } = buildDb([
      enrollment({ status: "active", trigger_config: MISSING_WITHOUT_O_FIELD }),
    ]);

    const s = await applyReactivityEvent(db, () => new Date(NOW), eventOfInbound());

    expect(s.reacted).toBe(1);
    expect(spyLocal2.patches[0]?.patch.outcome).toBe("replied");
  });

  it("explicit cancel_on_reply:false overrides defaults", async () => {
    const { db, espiao: spyLocal3 } = buildDb([
      enrollment({
        status: "waiting_reply",
        trigger_config: { kind: "appointment_no_show", params: {}, cancel_on_reply: false },
      }),
    ]);

    const s = await applyReactivityEvent(db, () => new Date(NOW), eventOfInbound());

    expect(s.reacted).toBe(1);
    expect(spyLocal3.patches[0]?.patch.outcome).not.toBe("replied");
    expect(spyLocal3.eventos.map((e) => e.event_type)).toContain("inbound_woke");
  });

  it("regression: other kinds without field still wake classification", async () => {
    const { db, espiao: spyLocal4 } = buildDb([
      enrollment({ status: "waiting_reply", trigger_config: { kind: "manual" } }),
    ]);

    const s = await applyReactivityEvent(db, () => new Date(NOW), eventOfInbound());

    expect(s.reacted).toBe(1);
    expect(spyLocal4.eventos.map((e) => e.event_type)).toContain("inbound_woke");
    expect(spyLocal4.eventos.map((e) => e.event_type)).not.toContain("reactivity_replied");
  });
});
