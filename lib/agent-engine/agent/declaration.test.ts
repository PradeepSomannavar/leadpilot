import { describe, expect, it } from "vitest";

import {
  fromDatabaseDeclaration,
  toDatabaseDeclaration,
  type TurnDeclaration,
} from "./declaration";

const INTERNAL: TurnDeclaration = {
  intencoes: [
    { o_que: "wants to reschedule", evidencia: "I can't make Tuesday" },
  ],
  promessas: [
    { o_que: "confirm the new time", prazo: "2026-08-07T14:00:00Z" },
    { o_que: "check whether the plan covers it", prazo: null },
  ],
  nada_a_declarar: false,
};

describe("turn declaration storage boundary", () => {
  it("serializes internal Portuguese keys to the English JSON stored in the database", () => {
    expect(toDatabaseDeclaration(INTERNAL)).toEqual({
      intents: [{ what: "wants to reschedule", evidence: "I can't make Tuesday" }],
      promises: [
        { what: "confirm the new time", deadline: "2026-08-07T14:00:00Z" },
        { what: "check whether the plan covers it", deadline: null },
      ],
      nothing_to_declare: false,
    });
  });

  it("round-trips a declaration through the database shape", () => {
    expect(fromDatabaseDeclaration(toDatabaseDeclaration(INTERNAL))).toEqual(INTERNAL);
  });

  it("keeps absent (null) distinct from a present empty declaration", () => {
    const empty = { intents: [], promises: [], nothing_to_declare: true };
    expect(fromDatabaseDeclaration(null)).toBeNull();
    expect(fromDatabaseDeclaration(undefined)).toBeNull();
    expect(fromDatabaseDeclaration(empty)).toEqual({
      intencoes: [],
      promessas: [],
      nada_a_declarar: true,
    });
  });

  it("defaults missing lists and flag to the schema defaults", () => {
    expect(fromDatabaseDeclaration({})).toEqual({
      intencoes: [],
      promessas: [],
      nada_a_declarar: false,
    });
  });

  it("rejects malformed values instead of exposing them to internal consumers", () => {
    expect(fromDatabaseDeclaration("text")).toBeNull();
    expect(fromDatabaseDeclaration([])).toBeNull();
    expect(
      fromDatabaseDeclaration({
        intencoes: [],
        promessas: [],
        nada_a_declarar: true,
      }),
    ).toBeNull();
    expect(
      fromDatabaseDeclaration({
        intents: [{ what: "wants to reschedule", evidence: "" }],
        promises: [],
        nothing_to_declare: false,
      }),
    ).toBeNull();
    expect(
      fromDatabaseDeclaration({
        intents: [],
        promises: [],
        nothing_to_declare: false,
        extra: true,
      }),
    ).toBeNull();
  });
});
