import { describe, expect, it } from "vitest";

import { isInvitationOpen, invitationStatus } from "./invitation-status";

const TIME = 3_600_000;
const now = Date.parse("2026-09-09T12:00:00.000Z");

describe("Invitation status", () => {
  it("Revocation wins even with future expiry", () => {
    expect(
      invitationStatus(
        {
          revoked_at: "2026-09-09T11:00:00.000Z",
          accepted_at: null,
          expires_at: "2026-09-10T12:00:00.000Z",
        },
        now,
      ),
    ).toBe("revogado");
  });

  it("Acceptance wins over later expiration", () => {
    expect(
      invitationStatus(
        {
          revoked_at: null,
          accepted_at: "2026-09-08T12:00:00.000Z",
          expires_at: "2026-09-09T00:00:00.000Z",
        },
        now,
      ),
    ).toBe("aceito");
  });

  it("Without acceptance or revocation, the clock decides", () => {
    expect(
      invitationStatus(
        { revoked_at: null, accepted_at: null, expires_at: new Date(now + TIME).toISOString() },
        now,
      ),
    ).toBe("pendente");
    expect(
      invitationStatus(
        { revoked_at: null, accepted_at: null, expires_at: new Date(now - TIME).toISOString() },
        now,
      ),
    ).toBe("expirado");
  });

  it("Exactly at expiry, already expired", () => {
    expect(
      invitationStatus(
        { revoked_at: null, accepted_at: null, expires_at: new Date(now).toISOString() },
        now,
      ),
    ).toBe("expirado");
  });
});

describe("Invitation remains open", () => {
  it("Pending and expired are open; accepted and revoked are not", () => {
    const base = { revoked_at: null, accepted_at: null };
    expect(
      isInvitationOpen({ ...base, expires_at: new Date(now + TIME).toISOString() }, now),
    ).toBe(true);
    expect(
      isInvitationOpen({ ...base, expires_at: new Date(now - TIME).toISOString() }, now),
    ).toBe(true);
    expect(
      isInvitationOpen(
        { revoked_at: null, accepted_at: "2026-09-08T12:00:00.000Z", expires_at: "x" },
        now,
      ),
    ).toBe(false);
    expect(
      isInvitationOpen(
        {
          revoked_at: "2026-09-08T12:00:00.000Z",
          accepted_at: null,
          expires_at: new Date(now + TIME).toISOString(),
        },
        now,
      ),
    ).toBe(false);
  });
});
