import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { ONBOARDING_TIME_ZONES, OFFERED_TIME_ZONES, offeredTimeZoneOrDefault, validTimeZone } from "@/lib/time/time-zones";

const offered = new Set(OFFERED_TIME_ZONES.map((f) => f.codigo));

describe("time zones: a single list", () => {
  it("every onboarding zone appears on the configuration screens", () => {
    const out = ONBOARDING_TIME_ZONES.map((f) => f.id).filter((id) => !offered.has(id));
    expect(out).toEqual([]);
  });

  it("Those who choose Rome during onboarding continue to see Rome afterwards", () => {
    expect(ONBOARDING_TIME_ZONES.map((f) => f.id)).toContain("Europe/Rome");
    expect(offeredTimeZoneOrDefault("Europe/Rome")).toBe("Europe/Rome");
    expect(offeredTimeZoneOrDefault("Europe/Madrid")).toBe("Europe/Madrid");
  });



  it("those who operate from Ecuador find their own time zone", () => {
    expect(offeredTimeZoneOrDefault("America/Guayaquil")).toBe("America/Guayaquil");
  });

  it("every option is a zone that Intl accepts", () => {
    const invalid = [...offered, ...ONBOARDING_TIME_ZONES.map((f) => f.id)].filter((tz) => !validTimeZone(tz));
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
