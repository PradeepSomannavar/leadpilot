import { describe, expect, it } from "vitest";

import { appointmentHref, calendarJumpFromMessage } from "./pulo-da-agenda";

const row = (over: Record<string, unknown> = {}) =>
  ({
    status: "failed",
    error_code: "compromisso_na_agenda",
    metadata: {},
    ...over,
  }) as Parameters<typeof calendarJumpFromMessage>[0];

describe("puloDaAgendaDaMensagem", () => {
  it("failed + skip code is a skip even without a snapshot", () => {
    expect(calendarJumpFromMessage(row())).toEqual({ appointment_id: null, motivo: null, titulo: null });
  });

  it("other outcomes are not skips: actual failure, sent message, queued row", () => {
    expect(calendarJumpFromMessage(row({ error_code: "storage_sign_failed" }))).toBeNull();
    expect(calendarJumpFromMessage(row({ status: "sent" }))).toBeNull();
    expect(calendarJumpFromMessage(row({ status: "queued", error_code: null }))).toBeNull();
  });

  it("reads existing snapshot and does not invent a message for unknown reasons", () => {
    const withSnapshot = row({
      metadata: { pulo_da_agenda: { appointment_id: "ap-1", motivo: "em_atendimento", titulo: "Avaliação" } },
    });
    expect(calendarJumpFromMessage(withSnapshot)).toEqual({
      appointment_id: "ap-1",
      motivo: "em_atendimento",
      titulo: "Avaliação",
    });
    const reasonUnknown = row({
      metadata: { pulo_da_agenda: { appointment_id: "ap-1", motivo: "outra_coisa", titulo: " " } },
    });
    expect(calendarJumpFromMessage(reasonUnknown)).toEqual({
      appointment_id: "ap-1",
      motivo: null,
      titulo: null,
    });
  });

  it("malformed snapshot (string, list, null) does not throw: only loses appointment", () => {
    for (const invalid of ["texto", ["ap-1"], null, 42]) {
      expect(calendarJumpFromMessage(row({ metadata: { pulo_da_agenda: invalid } }))).toEqual({
        appointment_id: null,
        motivo: null,
        titulo: null,
      });
    }
  });

  it("destination uses the existing calendar route; no invented link without id", () => {
    expect(appointmentHref({ appointment_id: "ap-1", motivo: null, titulo: null })).toBe(
      "/app/agenda?compromisso=ap-1",
    );
    expect(appointmentHref({ appointment_id: null, motivo: null, titulo: null })).toBeNull();
  });
});
