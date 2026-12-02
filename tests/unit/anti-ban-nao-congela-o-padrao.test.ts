import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { valorDeOverride } from "@/lib/ai/pacing-knobs";

describe("Anti-ban: a Switch that knows how to say 'don't move'", () => {
  it("value equal to default becomes null — saving the record does not create an override", () => {


    expect(valorDeOverride(false, false)).toBeNull();
    expect(valorDeOverride(true, true)).toBeNull();
  });

  it("value other than the default is a choice and becomes an override", () => {
    expect(valorDeOverride(false, true)).toBe(false);
    expect(valorDeOverride(true, false)).toBe(true);
  });

  it("the choice survives the change in the product default", () => {
    const choseTurn = valorDeOverride(false, true);
    expect(choseTurn).toBe(false);
  });

  it("SCREEN uses the rule — the right, uncalled function leaves the defect standing", () => {
    const sheet = readFileSync(
      join(process.cwd(), "components/connections/AntiBanSheet.tsx"),
      "utf8",
    );
    expect(
      /allow_sunday:\s*valorDeOverride\(/.test(sheet),
      "AntiBanSheet não usa valorDeOverride no save — o Switch voltou a gravar o default como override",
    ).toBe(true);
    expect(
      /allow_sunday:\s*form\.allow_sunday\s*,/.test(sheet),
      "AntiBanSheet ainda envia o booleano cru em algum ponto do save",
    ).toBe(false);
  });

  it("inherit is the state that accompanies the product when it changes its mind", () => {


    const inDayOfSave = valorDeOverride(false, false);
    expect(inDayOfSave).toBeNull();

    expect(inDayOfSave ?? true).toBe(true);
  });
});
