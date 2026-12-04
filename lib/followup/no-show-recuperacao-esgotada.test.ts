import { describe, expect, it } from "vitest";

import type { EnrollmentRow, NodeResult } from "./node-handlers";
import { avisoDeRecuperacaoEsgotada } from "./no-show-recuperacao-esgotada";

const enrollmentBase: EnrollmentRow = {
  id: "enr-1",
  organization_id: "org-1",
  pointer_id: "ptr-1",
  version_id: "ver-1",
  contact_id: "contact-1",
  conversation_id: "conv-1",
  current_node_id: "r3",
  status: "waiting_reply",
  next_eval_at: null,
  claimed_until: null,
  attempts: 0,
  max_attempts: 3,
  last_error: null,
  steps_taken: 6,
  outcome: null,
  cancel_reason: null,
  started_at: "2026-09-09T12:00:00.000Z",
  completed_at: null,
  updated_at: "2026-09-09T12:00:00.000Z",
  appointment_id: "appt-1",
  appointment_revision: 2,
};

const exhausted: NodeResult = { kind: "complete", outcome: "exhausted" };

describe("avisoDeRecuperacaoEsgotada", () => {
  it("exhausted unanswered no-show recovery opens warnings", () => {
    expect(avisoDeRecuperacaoEsgotada(enrollmentBase, exhausted, false)).toEqual({
      organization_id: "org-1",
      appointment_id: "appt-1",
      appointment_revision: 2,
      ref_enrollment_id: "enr-1",
    });
  });

  it("absent enrollment revisions remain null for compatibility", () => {
    const withoutRev = { ...enrollmentBase, appointment_revision: null };
    expect(avisoDeRecuperacaoEsgotada(withoutRev, exhausted, false)?.appointment_revision).toBeNull();
  });

  it("replay does not reopen warnings", () => {
    expect(avisoDeRecuperacaoEsgotada(enrollmentBase, exhausted, true)).toBeNull();
  });

  it("replied and untargeted null outcomes never warn", () => {
    expect(
      avisoDeRecuperacaoEsgotada(enrollmentBase, { kind: "complete", outcome: "replied" }, false),
    ).toBeNull();
    expect(
      avisoDeRecuperacaoEsgotada(
        enrollmentBase,
        { kind: "complete", outcome: null, cancel_reason: "fora do alvo" },
        false,
      ),
    ).toBeNull();
  });

  it("mere flow advancement without completion never warns", () => {
    const advance: NodeResult = {
      kind: "advance",
      next_node_id: "m3",
      next_eval_at: new Date("2026-09-09T15:00:00.000Z"),
    };
    expect(avisoDeRecuperacaoEsgotada(enrollmentBase, advance, false)).toBeNull();
  });

  it("enrollments without no-show appointment_id never warn", () => {
    const withoutAppt = { ...enrollmentBase, appointment_id: null };
    expect(avisoDeRecuperacaoEsgotada(withoutAppt, exhausted, false)).toBeNull();
  });
});
