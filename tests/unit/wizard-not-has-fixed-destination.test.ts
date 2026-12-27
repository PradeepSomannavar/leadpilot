import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";

const ROOT = resolve(__dirname, "../..");
const DIR_ACTIONS = resolve(ROOT, "app/actions/onboarding");

const ACTIONS = readdirSync(DIR_ACTIONS).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));


const DESTINATION_FIXED = /["'`]\/onboarding\/[a-z-]+["'`]/;

describe("as actions do onboarding", () => {
  it("there are actions to watch (vacuity guard)", () => {
    expect(ACTIONS.length).toBeGreaterThanOrEqual(4);
  });

  it("none sends the person to a SPECIFIC step", () => {
    const withDestinationFixed = ACTIONS.filter((file) => {
      const source = readFileSync(resolve(DIR_ACTIONS, file), "utf8");

      const withoutComments = source
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/^\s*\/\/.*$/gm, "");
      return DESTINATION_FIXED.test(withoutComments);
    });

    expect(
      withDestinationFixed,
      "destino fixo numa sequência que muda pula o passo novo em silêncio — " +
        "termine em `/onboarding` e deixe o roteador escolher",
    ).toEqual([]);
  });

  it("and neither do the wizard screens", () => {


    const screens = readdirSync(resolve(ROOT, "app/onboarding"), { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith("_"))
      .flatMap((d) =>
        readdirSync(resolve(ROOT, "app/onboarding", d.name))
          .filter((f) => f.endsWith(".tsx"))
          .map((f) => `${d.name}/${f}`),
      );

    const withDestinationFixed = screens.filter((rel) => {
      const source = readFileSync(resolve(ROOT, "app/onboarding", rel), "utf8");
      const withoutComments = source
        .replace(/\{?\/\*[\s\S]*?\*\/\}?/g, "")
        .replace(/^\s*\/\/.*$/gm, "");
      return /location\.href\s*=\s*["'`]\/onboarding\/[a-z-]+["'`]/.test(withoutComments);
    });

    expect(withDestinationFixed).toEqual([]);
  });
});
