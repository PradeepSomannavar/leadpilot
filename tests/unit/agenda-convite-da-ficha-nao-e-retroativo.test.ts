import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  checkpoint,
  withContactRecordInvitation,
  compare,
  localProjection,
  remoteProjection,
} from "@/lib/calendar/google/sync-model";
import type { AppointmentForGoogle } from "@/lib/calendar/google/evento";

const old: AppointmentForGoogle & { guest_email: string | null } = {
  id: "a",
  organization_id: "o",
  title: "Consultation",
  starts_at: "2026-10-10T12:00:00Z",
  ends_at: "2026-10-10T13:00:00Z",
  time_zone: "America/Sao_Paulo",
  status: "confirmed",
  location_kind: "in_person",
  guest_email: null,
};

const event = {
  id: "remote",
  summary: "Consultation",
  start: { dateTime: old.starts_at, timeZone: old.time_zone },
  end: { dateTime: old.ends_at },
};
const local = localProjection(old);
const remoto = remoteProjection(event, local, null);
const base = checkpoint(null, local, remoto, ["title", "description", "location", "guest"], true);

const RECORD_WITHOUT_INVITATION = { temEmail: true, eventoJaTemOEmail: false, cancelado: false };

describe("form invitation only comes with changes (doc 36 = b)", () => {
  it("old commitment that no one touched: remains converged, without guest group", () => {
    const decisao = withContactRecordInvitation(compare(base, local, remoto), RECORD_WITHOUT_INVITATION);
    expect(decisao.kind).toBe("converged");
    expect(decisao.groups).not.toContain("guest");
  });

  it("appointment changed after update: the invitation goes with the change", () => {
    const remarcado = { ...old, starts_at: "2026-10-10T14:00:00Z", ends_at: "2026-10-10T15:00:00Z" };
    const l = localProjection(remarcado);
    const decisao = withContactRecordInvitation(compare(base, l, remoteProjection(event, l, base)), RECORD_WITHOUT_INVITATION);
    expect(decisao.kind).toBe("publish");
    expect(decisao.groups).toContain("guest");
  });

  it("changed, but the event already has the email: nothing to add", () => {
    const remarcado = { ...old, starts_at: "2026-10-10T14:00:00Z", ends_at: "2026-10-10T15:00:00Z" };
    const l = localProjection(remarcado);
    const decisao = withContactRecordInvitation(compare(base, l, remoteProjection(event, l, base)), {
      ...RECORD_WITHOUT_INVITATION,
      eventoJaTemOEmail: true,
    });
    expect(decisao.groups).not.toContain("guest");
  });

  it("canceled or form without email: never invites", () => {
    const publish = { kind: "publish" as const, shared: true, groups: [] };
    expect(withContactRecordInvitation(publish, { ...RECORD_WITHOUT_INVITATION, cancelado: true }).groups).toEqual([]);
    expect(withContactRecordInvitation(publish, { ...RECORD_WITHOUT_INVITATION, temEmail: false }).groups).toEqual([]);
  });

  it("the executor decides by the rule — not by a specific condition", () => {
    const source = fs.readFileSync(
      path.join(__dirname, "..", "..", "lib", "calendar", "google", "sync-executor.ts"),
      "utf8",
    );
    expect(source).toMatch(/const decision = withContactRecordInvitation\(compare\(base, local, remote\)/);
    expect(source).not.toMatch(/decision\.kind === "converged" \|\| decision\.kind === "publish"/);
  });
});
