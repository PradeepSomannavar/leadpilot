
import { describe, expect, it, vi } from "vitest";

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

function buildDb(
  enrollments: LiveEnrollmentRef[],
  opts: { bloqueado?: boolean } = {},
): { db: ReactivityAdminClient; espiao: Spy } {
  const spy: Spy = { eventos: [], patches: [] };

  const db: ReactivityAdminClient = {
    async loadConversationContactId() {
      return CONTACT;
    },
    async loadContactBlocked() {
      return opts.bloqueado ?? false;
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
    id: "enr-1",
    status: "active",
    current_node_id: "w1",
    steps_taken: 3,
    pointer_id: "ptr-1",
    handoff_policy: "pause",
    trigger_config: null,
    ...over,
  };
}

function eventOfInbound(over: Partial<EventRow> = {}): EventRow {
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
    ...over,
  };
}

describe("reactivity — dormant enrollment", () => {
  it("customer messages leave dormant waits untouched", async () => {
    const { db, espiao: spyLocal } = buildDb([enrollment({ status: "dormente" })]);

    const s = await applyReactivityEvent(db, () => new Date(NOW), eventOfInbound());

    expect(s.reacted).toBe(0);
    expect(spyLocal.eventos).toEqual([]);
    expect(spyLocal.patches).toEqual([]);
  });

  it("cancel_on_reply does not cancel dormant waits", async () => {
    const { db, espiao: spyLocal2 } = buildDb([
      enrollment({ status: "dormente", trigger_config: { kind: "manual", cancel_on_reply: true } }),
    ]);

    const s = await applyReactivityEvent(db, () => new Date(NOW), eventOfInbound());

    expect(s.reacted).toBe(0);
    expect(spyLocal2.patches).toEqual([]);
  });

  it("opt-out DOES cancel; hard stop has no status exceptions", async () => {
    const { db, espiao: spyLocal3 } = buildDb([enrollment({ status: "dormente" })], { bloqueado: true });

    const s = await applyReactivityEvent(db, () => new Date(NOW), eventOfInbound());

    expect(s.reacted).toBe(1);
    expect(spyLocal3.patches[0]?.patch.status).toBe("cancelled");
    expect(spyLocal3.patches[0]?.patch.outcome).toBe("opted_out");
  });
});

describe("reactivity — ordinary waits retain behavior", () => {
  it("messages wake ordinary waits", async () => {
    const { db, espiao: spyLocal4 } = buildDb([enrollment({ status: "active" })]);

    const s = await applyReactivityEvent(db, () => new Date(NOW), eventOfInbound());

    expect(s.reacted).toBe(1);
    expect(spyLocal4.eventos.map((e) => e.event_type)).toContain("inbound_woke");
    expect(spyLocal4.patches[0]?.patch.updated_at).toBeUndefined();
    expect(spyLocal4.patches[0]?.patch.next_eval_at).toBeDefined();
  });

  it("cancel_on_reply cancels ordinary waits", async () => {
    const { db, espiao: spyLocal5 } = buildDb([
      enrollment({ status: "active", trigger_config: { kind: "manual", cancel_on_reply: true } }),
    ]);

    const s = await applyReactivityEvent(db, () => new Date(NOW), eventOfInbound());

    expect(s.reacted).toBe(1);
    expect(spyLocal5.patches[0]?.patch.outcome).toBe("replied");
  });

  it("dormant and ordinary waits coexist independently", async () => {


    const { db, espiao: spyLocal6 } = buildDb([
      enrollment({ id: "enr-dorme", status: "dormente" }),
      enrollment({ id: "enr-anda", status: "active" }),
    ]);

    const s = await applyReactivityEvent(db, () => new Date(NOW), eventOfInbound());

    expect(s.reacted).toBe(1);
    expect(spyLocal6.eventos.every((e) => e.enrollment_id === "enr-anda")).toBe(true);
  });

  it("messages never wake waits parked afterward", async () => {
    const { db, espiao: spyLocal7 } = buildDb([
      enrollment({
        status: "waiting_reply",
        updated_at: "2026-09-20T19:35:47.000Z",
      }),
    ]);

    const s = await applyReactivityEvent(
      db,
      () => new Date(NOW),
      eventOfInbound({ created_at: "2026-09-20T19:35:45.000Z" }),
    );

    expect(s.reacted).toBe(0);
    expect(spyLocal7.eventos).toEqual([]);
    expect(spyLocal7.patches).toEqual([]);
  });
});

describe("reactivity — handoff excludes dormant waits", () => {
  it("sleeping enrollments never pause", async () => {
    const { db, espiao: spyLocal8 } = buildDb([enrollment({ status: "dormente" })]);
    const spyLoad = vi.spyOn(db, "loadLiveEnrollmentsForContact");

    const s = await applyReactivityEvent(db, () => new Date(NOW), {
      id: "44444444-4444-4444-8444-444444444444",
      organization_id: ORG,
      event_type: "ai.handoff_triggered",
      payload: { conversation_id: "conv-1" },
    } as never);

    expect(s.reacted).toBe(0);
    expect(spyLocal8.patches).toEqual([]);

    for (const call of spyLoad.mock.calls) {
      expect(call[2] ?? []).not.toContain("dormente");
    }
  });
});

describe("reactivity — coletando service scripts (#1130 PR 2)", () => {
  it("opt-out DOES cancel", async () => {
    const { db, espiao: spyLocal9 } = buildDb([enrollment({ status: "coletando" })], { bloqueado: true });
    const s = await applyReactivityEvent(db, () => new Date(NOW), eventOfInbound());
    expect(s.reacted).toBe(1);
    expect(spyLocal9.patches[0]?.patch).toMatchObject({ status: "cancelled" });
  });

  it("ordinary messages do NOT alter scripts; turns control them", async () => {
    const { db, espiao: spyLocal10 } = buildDb([
      enrollment({ status: "coletando", trigger_config: { kind: "manual", cancel_on_reply: true } }),
    ]);
    const s = await applyReactivityEvent(db, () => new Date(NOW), eventOfInbound());
    expect(s.reacted).toBe(0);
    expect(spyLocal10.patches).toEqual([]);
  });
});
