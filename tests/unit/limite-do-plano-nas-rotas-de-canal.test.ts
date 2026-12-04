import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const read = (file: string) => readFileSync(join(ROOT, file), "utf8");

const ROUTES = [
  "app/api/v1/channel-sessions/route.ts",
  "app/api/v1/onboarding/whatsapp/session/route.ts",
  "app/api/v1/channels/official/route.ts",
  "app/api/v1/channels/partner/route.ts",
  "app/api/v1/channels/social/route.ts",
  "app/api/v1/channels/graph-partner/route.ts",
] as const;


const EMBRULHAVAM = ["lib/channels/connect-waha.ts", "lib/channels/social/store.ts"] as const;

describe("the plan number limit reaches the screen on every door", () => {
  it.each(ROUTES)("%s translates trigger refusal", (route) => {
    expect(read(route)).toMatch(/traduzirLimiteDoPlano\(/);
  });

  it.each(EMBRULHAVAM)("%s returns RAW limit refusal", (file) => {
    expect(read(file)).toMatch(/if \(lerLimiteEstourado\(error\)\) throw error;/);
  });
});
