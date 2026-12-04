import { describe, expect, it } from "vitest";

import {
  callbacksHabilitados,
  filtrarToolsComCallbackDesabilitado,
  podeExporScheduleFollowup,
} from "./callback-policy";

describe("agent-created return policy", () => {
  it.each([
    [undefined, true],
    [{ enabled: false, flow_pointer_ids: [] }, true],
    [{ callback_enabled: true }, true],
    [{ callback_enabled: false }, false],
    [null, true],
    ["inválido", true],
  ])("interprets %j as callback_enabled=%s", (followup, expected) => {
    expect(callbacksHabilitados(followup)).toBe(expected);
  });

  it("offers schedule_followup only with knobs and enabled callbacks", () => {
    const knobs = { minAheadMs: 60_000 };
    expect(podeExporScheduleFollowup(undefined, knobs)).toBe(true);
    expect(podeExporScheduleFollowup({ callback_enabled: true }, knobs)).toBe(true);
    expect(podeExporScheduleFollowup({ callback_enabled: false }, knobs)).toBe(false);
    expect(podeExporScheduleFollowup(undefined, undefined)).toBe(false);
  });

  it("removes only return-creation MCP tool, retaining reads/cancellation/flows/calendar", () => {
    const ids = [
      "crm_schedule_followup",
      "crm_list_followups",
      "crm_cancel_followup",
      "crm_enroll_followup_flow",
      "crm_propose_reactivation",
      "crm_book_appointment",
      "crm_find_and_book_appointment",
    ];

    expect(filtrarToolsComCallbackDesabilitado(ids, { callback_enabled: false })).toEqual([
      "crm_list_followups",
      "crm_cancel_followup",
      "crm_enroll_followup_flow",
      "crm_propose_reactivation",
      "crm_book_appointment",
      "crm_find_and_book_appointment",
    ]);
    expect(filtrarToolsComCallbackDesabilitado(ids, undefined)).toEqual(ids);
    expect(filtrarToolsComCallbackDesabilitado(ids, { callback_enabled: true })).toEqual(ids);
  });
});
