import { describe, expect, it } from "vitest";

import {
  MAX_TEAM_GUESTS,
  teamToSave,
  isOnCalendarOf,
  normalizeTeamGuests,
} from "./convidados-da-equipe";

const ANA = "11111111-1111-4111-8111-111111111111";
const BRUNO = "22222222-2222-4222-8222-222222222222";
const CAIO = "33333333-3333-4333-8333-333333333333";

describe("team to save", () => {
  it("sends nothing when nobody changed", () => {
    expect(teamToSave([ANA, BRUNO], [ANA, BRUNO])).toBeUndefined();
  });

  it("sends nothing when ordering changes but the set stays the same", () => {
    expect(teamToSave([ANA, BRUNO], [BRUNO, ANA])).toBeUndefined();
  });

  it("sends the new list when someone joins", () => {
    expect(teamToSave([ANA], [ANA, BRUNO])).toEqual([ANA, BRUNO]);
  });

  it("sends the new list when someone leaves", () => {
    expect(teamToSave([ANA, BRUNO], [ANA])).toEqual([ANA]);
  });

  it("sends an empty list when everyone is removed", () => {
    expect(teamToSave([ANA, BRUNO], [])).toEqual([]);
  });

  it("treats absent and empty as the same starting point", () => {
    expect(teamToSave(undefined, [])).toBeUndefined();
    expect(teamToSave(null, [ANA])).toEqual([ANA]);
  });

  it("ignores an invalid ID on one side without inventing a difference", () => {
    expect(teamToSave([ANA, "lixo"], [ANA])).toBeUndefined();
  });

  it("respects the schema's shared limit", () => {
    const many = Array.from(
      { length: MAX_TEAM_GUESTS + 5 },
      (_, i) => `${String(i).padStart(8, "0")}-1111-4111-8111-111111111111`,
    );
    expect(teamToSave([], many)).toHaveLength(MAX_TEAM_GUESTS);
  });
});

describe("team to save — a guest who left the organization", () => {
  const PEOPLE = [ANA, BRUNO];

  it("adding someone does not resend the departed person's ID", () => {
    expect(teamToSave([ANA, CAIO], [ANA, CAIO, BRUNO], PEOPLE)).toEqual([ANA, BRUNO]);
  });

  it("removing someone also removes the departed person's ID", () => {
    expect(teamToSave([ANA, CAIO], [CAIO], PEOPLE)).toEqual([]);
  });

  it("without edits still sends nothing — leaves the appointment unchanged", () => {
    expect(teamToSave([ANA, CAIO], [ANA, CAIO], PEOPLE)).toBeUndefined();
  });

  it("an unloaded people list does not filter anyone", () => {
    expect(teamToSave([ANA], [ANA, CAIO], [])).toEqual([ANA, CAIO]);
    expect(teamToSave([ANA], [ANA, CAIO])).toEqual([ANA, CAIO]);
  });
});

describe("existing rules continue to apply", () => {
  it("deduplicates and rejects non-UUID IDs", () => {
    expect(normalizeTeamGuests([ANA, ANA, "x", BRUNO])).toEqual([ANA, BRUNO]);
  });

  it("a person's calendar includes appointments where they are invited", () => {
    expect(isOnCalendarOf({ responsavelId: CAIO, convidadosDaEquipe: [ANA] }, ANA)).toBe(true);
    expect(isOnCalendarOf({ responsavelId: CAIO, convidadosDaEquipe: [ANA] }, BRUNO)).toBe(false);
  });
});
