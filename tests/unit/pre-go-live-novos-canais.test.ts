import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { metadataInicialDoCanal } from "@/lib/ai/elegibilidade/pre-go-live";

const ROOT = process.cwd();

const PATHS_OF_CREATION = [
  "app/api/v1/channels/official/route.ts",
  "lib/channels/connect.ts",
] as const;

describe("every channel created by the interface is born in pre-go-live", () => {
  it.each(PATHS_OF_CREATION)("%s uses shared initial configuration", (file) => {
    const source = readFileSync(resolve(ROOT, file), "utf8");
    expect(source).toMatch(/import \{ metadataInicialDoCanal \}/);
    expect(source).toMatch(/metadata:\s*metadataInicialDoCanal\(\)/);
  });

  it.each([
    "app/api/v1/channel-sessions/route.ts",
    "app/api/v1/onboarding/whatsapp/session/route.ts",
  ])("%s creates via transactional reservation with pre-go-live in the schema", (file) => {
    const source = readFileSync(resolve(ROOT, file), "utf8");
    expect(source).toMatch(/await connectWahaChannel\(/);
    expect(source).not.toMatch(/\.insert\(/);
    const helper = readFileSync(resolve(ROOT, "lib/channels/connect-waha.ts"), "utf8");
    expect(helper).toContain('authDb.rpc("fn_reserve_channel_connection"');
    const baseline = readFileSync(resolve(ROOT, "supabase/baseline.sql"), "utf8");
    const fn = baseline.slice(baseline.lastIndexOf("create or replace function public.fn_reserve_channel_connection(")).split("\n$$;")[0]!;
    const initial = fn.match(/'(\{"ai_gate"[^']+\})'::jsonb/);
    expect(initial).not.toBeNull();
    expect(JSON.parse(initial![1]!)).toEqual(metadataInicialDoCanal());
    expect(fn).toContain("case when p_onboarding then '{\"onboarding\":true}'::jsonb");
    expect(fn).toContain("left(replace(p_org::text,'-',''),8)");
  });

  it("reconnecting partner channel preserves the configuration that already existed", () => {
    const source = readFileSync(resolve(ROOT, "lib/channels/connect.ts"), "utf8");
    const update = source.slice(
      source.indexOf('? await admin.from("channel_sessions").update(linha)'),
      source.indexOf(": await admin", source.indexOf('? await admin.from("channel_sessions").update(linha)')),
    );
    expect(update).not.toContain("metadataInicialDoCanal");
  });
});
