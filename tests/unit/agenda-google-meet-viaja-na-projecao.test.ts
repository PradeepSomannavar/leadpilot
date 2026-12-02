import { describe, expect, it } from "vitest";

import {
  type AgendamentoParaGoogle,
  paraEventoDoGoogle,
} from "@/lib/agenda/google/evento";
import {
  checkpoint,
  compare,
  groups,
  localProjection,
} from "@/lib/agenda/google/sync-model";

const LINK = "https://meet.google.com/abc-defg-hij";

function appointment(overwrites: Partial<AgendamentoParaGoogle> = {}): AgendamentoParaGoogle {
  return {
    id: "22222222-2222-4222-8222-222222222222",
    organization_id: "11111111-1111-4111-8111-111111111111",
    title: "Consulta de avaliação",
    starts_at: "2026-09-02T17:00:00.000Z",
    ends_at: "2026-09-02T17:30:00.000Z",
    time_zone: "America/Sao_Paulo",
    status: "confirmed",
    location_kind: "google_meet",
    location_details: "Atendimento online",
    ...overwrites,
  };
}

const local = (a: Partial<AgendamentoParaGoogle>) => paraEventoDoGoogle(appointment(a)).location;

describe("event location — google_meet branch (#2063)", () => {
  it("without the marker, the Calendar Meet link DOES NOT enter the projection", () => {

    expect(paraEventoDoGoogle(appointment({ meeting_url: LINK }))).toEqual(
      paraEventoDoGoogle(appointment({ meeting_url: null })),
    );
    expect(local({ meeting_url: LINK })).toBe("Atendimento online");
  });

  it("with the open space marker, the link is the location", () => {
    expect(local({ meeting_url: LINK, meet_aberto: true })).toBe(LINK);
  });

  it("the bullet beats the details, as in the video_link", () => {
    expect(local({ meeting_url: LINK, meet_aberto: true, location_details: "Atendimento online" })).toBe(LINK);
    expect(local({ meeting_url: LINK, meet_aberto: true, location_details: "Atendimento online" })).toBe(
      local({
        location_kind: "video_link",
        meeting_url: LINK,
        location_details: "Atendimento online",
      }),
    );
  });

  it("control: marker without link still does not create a location", () => {

    expect(local({ meeting_url: null, meet_aberto: true })).toBe("Atendimento online");
  });

  it("controls: no link and no details, there is no location", () => {
    expect(paraEventoDoGoogle(appointment({ meeting_url: null, location_details: null }))).not.toHaveProperty(
      "location",
    );
  });
});

describe("the projection does not change on its own (#2063 — the rule that the review measured)", () => {
  it("the Calendar link that arrives later does not make the projection publishable", () => {
    const published = localProjection(appointment({ meeting_url: null }));
    const base = checkpoint(null, published, published, groups, true);


    const next = localProjection(appointment({ meeting_url: LINK }));
    const remoto = { ...published, outbound: { ...published.outbound } };
    const decisao = compare(base, next, remoto);

    expect(decisao.kind).toBe("converged");
    expect(decisao.groups).toEqual([]);
  });

  it("the published open space link converges in the next pass", () => {
    const open = localProjection(appointment({ meeting_url: LINK, meet_aberto: true }));
    const eco = { ...open, outbound: { ...open.outbound } };
    const base = checkpoint(null, open, eco, groups, true);
    expect(open.outbound.location).toBe(localProjection(appointment({ location_details: LINK })).outbound.location);
    const next = localProjection(appointment({ meeting_url: LINK, meet_aberto: true }));
    const decisao = compare(base, next, eco);
    expect(decisao.kind).toBe("converged");
    expect(decisao.groups).toEqual([]);
  });
});
