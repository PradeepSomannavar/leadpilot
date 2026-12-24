import { describe, expect, it } from "vitest";

import { enrollmentPublishedFollowUp, normalizeFollowupFromDb } from "./followup-window";

describe("followup DB boundary", () => {
  it("maps persisted when_appointment_exists to the internal choice", () => {
    expect(normalizeFollowupFromDb({ enabled: true, when_appointment_exists: "do_not_send" })).toEqual({
      enabled: true,
      quando_ha_compromisso: "nao_enviar",
    });
  });

  it("keeps legacy Portuguese rows and unrelated fields intact", () => {
    const legacy = { enabled: true, quando_ha_compromisso: "enviar", send_window: null };
    expect(normalizeFollowupFromDb(legacy)).toBe(legacy);
  });

  it("normalizes the published version row read for an enrollment", async () => {
    const db = {
      async query() {
        return { rows: [{ followup: { enabled: true, when_appointment_exists: "defer" } }] };
      },
    };

    await expect(enrollmentPublishedFollowUp(db as never, "org-1", "enrollment-1")).resolves.toEqual({
      enabled: true,
      quando_ha_compromisso: "adiar",
    });
  });
});
