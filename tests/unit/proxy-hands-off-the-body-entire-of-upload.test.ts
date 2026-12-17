import { describe, expect, it } from "vitest";
import nextConfig from "../../next.config";
import { MAX_MEDIA_BYTES } from "@/lib/messaging/media/types";

describe("next.config — limite do corpo que o proxy repassa", () => {
  it("cobre o teto de mídia mais a folga do lerCorpoComTeto", () => {
    expect(nextConfig.experimental?.proxyClientMaxBodySize).toBeGreaterThanOrEqual(
      MAX_MEDIA_BYTES + 1_048_576,
    );
  });
});
