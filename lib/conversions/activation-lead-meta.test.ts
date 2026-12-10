import { describe, expect, it } from "vitest";

import { metaLeadActivation, leadCreatedAfterActivation } from "./activation-lead-meta";

describe("Causal birth cutoff", () => {
  it("Disabled by default and for invalid dates", () => {
    expect(metaLeadActivation(null)).toBeNull();
    expect(metaLeadActivation("2026-10-16T01:00:00")).toBeNull();
    expect(leadCreatedAfterActivation(null, "2026-10-16T01:01:00Z")).toBe(false);
  });

  it("Uses database microseconds and does not send an earlier birth in the same millisecond", () => {
    const cutoff = "2026-10-16T01:00:00.123456+00:00";
    expect(leadCreatedAfterActivation(cutoff, "2026-10-16T01:00:00.123455+00:00")).toBe(false);
    expect(leadCreatedAfterActivation(cutoff, "2026-10-16T01:00:00.123456+00:00")).toBe(false);
    expect(leadCreatedAfterActivation(cutoff, "2026-10-16T01:00:00.123457+00:00")).toBe(true);
  });
});
