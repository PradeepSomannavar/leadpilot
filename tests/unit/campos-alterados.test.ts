import { describe, expect, it } from "vitest";

import { camposAlterados } from "@/lib/leads/campos-alterados";

const BEFORE = {
  id: "abc",
  title: "Carlos — Clínica Vida",
  description: "estourou o prazo do estágio",
  value_cents: 45000,
  currency: "BRL",
  expected_close_date: "2026-08-01",
  tags: ["vip", "recompra"],
  owner_user_id: null,
  updated_at: "2026-07-25T10:00:00Z",
};

describe("camposAlterados", () => {
  it("the form dictates everything; only the description changed", () => {
    const patch = {
      updated_at: "2026-07-25T11:28:00Z",
      title: BEFORE.title,
      description: "outro texto",
      value_cents: BEFORE.value_cents,
      expected_close_date: BEFORE.expected_close_date,
      tags: ["recompra", "vip"],
    };
    expect(camposAlterados(patch, BEFORE)).toEqual(["description"]);
  });

  it("saving without changing anything is not an event — empty list", () => {
    const patch = {
      updated_at: "2026-07-25T11:28:00Z",
      title: BEFORE.title,
      description: BEFORE.description,
      tags: [...BEFORE.tags],
    };
    expect(camposAlterados(patch, BEFORE)).toEqual([]);
  });

  it("derived field is never 'what the person changed'", () => {


    const patch = { updated_at: "novo", assigned_at: "novo", owner_kind: "user" };
    expect(camposAlterados(patch, BEFORE)).toEqual([]);
  });

  it("empty and null are the same state — they do not mark change", () => {


    expect(camposAlterados({ owner_user_id: "" }, BEFORE)).toEqual([]);
    expect(camposAlterados({ description: null }, { description: undefined })).toEqual([]);
  });

  it("tags: adding is a change, reordering is not", () => {
    expect(camposAlterados({ tags: ["vip", "recompra", "novo"] }, BEFORE)).toEqual(["tags"]);
    expect(camposAlterados({ tags: ["recompra", "vip"] }, BEFORE)).toEqual([]);
  });

  it("NEW field in the patch, absent in the previous one, counts as a change", () => {


    expect(camposAlterados({ custom_fields: { plano: "premium" } }, BEFORE)).toEqual([
      "custom_fields",
    ]);
  });

  it("number does not become a string by accident", () => {
    expect(camposAlterados({ value_cents: 45000 }, BEFORE)).toEqual([]);
    expect(camposAlterados({ value_cents: 45001 }, BEFORE)).toEqual(["value_cents"]);
  });
});
