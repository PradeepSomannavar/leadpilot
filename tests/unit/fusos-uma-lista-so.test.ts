import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { FUSOS_DO_ONBOARDING, FUSOS_OFERECIDOS, fusoOferecidoOuPadrao, fusoValido } from "@/lib/tempo/fusos";

const offered = new Set(FUSOS_OFERECIDOS.map((f) => f.codigo));

describe("time zones: a single list", () => {
  it("every onboarding zone appears on the configuration screens", () => {
    const out = FUSOS_DO_ONBOARDING.map((f) => f.id).filter((id) => !offered.has(id));
    expect(out).toEqual([]);
  });

  it("Those who choose Rome during onboarding continue to see Rome afterwards", () => {
    expect(FUSOS_DO_ONBOARDING.map((f) => f.id)).toContain("Europe/Rome");
    expect(fusoOferecidoOuPadrao("Europe/Rome")).toBe("Europe/Rome");
    expect(fusoOferecidoOuPadrao("Europe/Madrid")).toBe("Europe/Madrid");
  });



  it("those who operate from Ecuador find their own time zone", () => {
    expect(fusoOferecidoOuPadrao("America/Guayaquil")).toBe("America/Guayaquil");
  });

  it("every option is a zone that Intl accepts", () => {
    const invalid = [...offered, ...FUSOS_DO_ONBOARDING.map((f) => f.id)].filter((tz) => !fusoValido(tz));
    expect(invalid).toEqual([]);
  });

  it.each(["app/app/settings/tenant/_form.tsx", "app/app/settings/profile/_form.tsx", "app/onboarding/welcome/_form.tsx"])(
    "%s does not write time zone list by hand",
    (file) => {
      const source = readFileSync(join(process.cwd(), file), "utf8");

      expect(source).not.toMatch(/["'](?:America|Europe|Africa)\/[A-Za-z_]+["']/);
    },
  );
});
