import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

import {
  RAZAO_NAO_SELECIONADA,
  prospectingInputSchema,
  razaoDeAbordarSelecionado,
} from "@/lib/prospecting/schema";

const UUID = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

describe("action `select` no schema", () => {
  it("accepts the new action with candidate list and boolean", () => {
    expect(
      prospectingInputSchema.safeParse({
        action: "select",
        id: UUID(1),
        candidate_ids: [UUID(2), UUID(3)],
        selected: false,
      }).success,
    ).toBe(true);
  });

  it("rejects `select` without a list, with an empty list or with an extra field", () => {
    expect(
      prospectingInputSchema.safeParse({
        action: "select",
        id: UUID(1),
        candidate_ids: [],
        selected: false,
      }).success,
    ).toBe(false);
    expect(
      prospectingInputSchema.safeParse({
        action: "select",
        id: UUID(1),
        selected: false,
      }).success,
    ).toBe(false);
    expect(
      prospectingInputSchema.safeParse({
        action: "select",
        id: UUID(1),
        candidate_ids: [UUID(2)],
        selected: false,
        extra: true,
      }).success,
    ).toBe(false);
  });
});

describe("activation decision (pure function)", () => {
  it("the unmarked one NEVER enters the queue — it goes to Not approached with the exact reason", () => {
    expect(razaoDeAbordarSelecionado(false)).toBe(RAZAO_NAO_SELECIONADA);
    expect(RAZAO_NAO_SELECIONADA).toBe("Not selected by the operator.");
  });

  it("the marked one follows the normal path (the function does not invent a reason)", () => {
    expect(razaoDeAbordarSelecionado(true)).toBeNull();
  });
});

describe("activation pastes the decision into the queue (reading from store.ts)", () => {
  const source = fs.readFileSync(
    path.resolve(__dirname, "../../lib/prospecting/store.ts"),
    "utf8",
  );

  it("decides by the selection of EACH candidate, in `status='new'`", () => {
    expect(source).toMatch(/razaoDeAbordarSelecionado\(p\.selected\)/);
  });

  it("the unmarked one becomes `skipped` without entering the queue, using the decided reason", () => {
    const i = source.indexOf("razaoDeAbordarSelecionado(p.selected)");
    const block = source.slice(i, i + 400);
    expect(block).toMatch(/update prospecting_candidates set status='skipped'/);
    expect(block).toMatch(/error=\$3/);
    expect(block).toMatch(/selectionReason/);
    expect(block).toMatch(/continue;/);
  });

  it("the `Candidate` carries `selected` from the bank for the decision", () => {
    expect(source).toMatch(/selected: boolean/);
  });

  it("the pre-existing `skipped` reasons remain there (the selection does not suppress the rest)", () => {
    expect(source).toMatch(/No valid Brazilian phone number\./);
    expect(source).toMatch(/Contact already exists in the CRM; conversation kept\./);
  });
});

describe("the route exposes and persists the selection (route read)", () => {
  const route = fs.readFileSync(
    path.resolve(__dirname, "../../app/api/v1/prospecting/route.ts"),
    "utf8",
  );

  it("GET returns `p.selected` for each candidate", () => {
    expect(route).toMatch(/p\.selected/);
  });

  it("action `select` only changes campaign candidate in `draft`", () => {
    expect(route).toMatch(/status='draft'/);
  });

  it("the `select` action only changes a candidate still `new` (does not rewrite in progress)", () => {
    expect(route).toMatch(/status='new'/);
  });
});