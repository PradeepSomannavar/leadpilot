import { describe, expect, it } from "vitest";

import type { AppointmentForGoogle } from "@/lib/calendar/google/evento";
import {
  checkpoint,
  compare,
  delta,
  hash,
  localProjection,
  remoteProjection,
} from "@/lib/calendar/google/sync-model";

const APPOINTMENT: AppointmentForGoogle & { guest_email: string | null } = {
  id: "a1",
  organization_id: "o1",
  title: "Avaliação inicial",
  starts_at: "2026-11-02T15:00:00Z",
  ends_at: "2026-11-02T16:00:00Z",
  time_zone: "America/Sao_Paulo",
  status: "confirmed",
  location_kind: "in_person",
  guest_email: null,
};


const eventRemoto = {
  id: "remote-1",
  summary: APPOINTMENT.title,
  start: { dateTime: APPOINTMENT.starts_at, timeZone: APPOINTMENT.time_zone },
  end: { dateTime: APPOINTMENT.ends_at },
};


const localInitial = localProjection(APPOINTMENT);
const remotoInitial = remoteProjection(eventRemoto, localInitial, null);
const base = checkpoint(null, localInitial, remotoInitial, ["title", "description", "location", "guest"], true);

describe("title edited in CRM becomes `publish` of group `title` (#3776)", () => {
  it("the title hash changes when the title changes — and the checkpoint keeps the OLD", () => {
    const edited = localProjection({ ...APPOINTMENT, title: "Consulta de retorno" });

    expect(edited.outbound.title).toBe(hash("Consulta de retorno"));
    expect(edited.outbound.title).not.toBe(base.local.title);

    expect(JSON.stringify(base)).not.toContain("Avaliação inicial");
  });

  it("reconciliation says `publish` with group `title` dirty", () => {
    const edited = localProjection({ ...APPOINTMENT, title: "Consulta de retorno" });

    const remoto = remoteProjection(eventRemoto, edited, base);

    const decisao = compare(base, edited, remoto);

    expect(decisao.kind).toBe("publish");
    expect(decisao.groups).toContain("title");
  });

  it("the PATCH that goes to Google takes the NEW `summary` — not an empty ACK", () => {
    const edited = localProjection({ ...APPOINTMENT, title: "Consulta de retorno" });
    const remoto = remoteProjection(eventRemoto, edited, base);
    const decisao = compare(base, edited, remoto);

    const patch = delta(
      { ...APPOINTMENT, title: "Consulta de retorno" },
      eventRemoto,
      base,
      decisao.groups,
      decisao.shared,
    );

    expect(patch.summary).toBe("Consulta de retorno");
  });

  it("title equal to the last synchronization does not generate writing", () => {
    const remoto = remoteProjection(eventRemoto, localInitial, base);

    expect(compare(base, localInitial, remoto).kind).toBe("converged");
  });
});
