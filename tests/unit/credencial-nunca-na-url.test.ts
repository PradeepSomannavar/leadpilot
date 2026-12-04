import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";

const DIR = resolve(__dirname, "../../components/auth");


const FORMS = readdirSync(DIR).filter((f) => f.endsWith("Form.tsx"));

describe("authentication forms", () => {
  it("there are forms to monitor (vacuity guard)", () => {


    expect(FORMS.length).toBeGreaterThanOrEqual(5);
  });

  it("none of them submit in GET — credential never goes to the URL", () => {
    const withoutMethod = FORMS.filter((file) => {
      const source = readFileSync(resolve(DIR, file), "utf8");
      if (!/<form\b/.test(source)) return false;
      return !/method="post"/.test(source);
    });

    expect(
      withoutMethod,
      "sem `method=\"post\"`, o submit nativo (bundle que não carregou) manda " +
        "senha e código na query string — histórico, log e Referer",
    ).toEqual([]);
  });
});
