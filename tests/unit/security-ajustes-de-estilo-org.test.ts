// @vitest-environment node
import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const route = fs.readFileSync(
  path.join(process.cwd(), "app/api/v1/ai/style-adjustments/route.ts"),
  "utf8",
);
const runtime = fs.readFileSync(
  path.join(process.cwd(), "lib/agent-engine/guardrails/ajustes-de-estilo-da-org.ts"),
  "utf8",
);

describe("security of style adjustments by organization", () => {
  it("writing requires admin and respects support lock", () => {
    expect(route).toContain('requireSupportWrite()');
    expect(route).toContain('requireRole("admin", { resource: "ai_style_adjustments" })');
  });

  it("reading and writing arrest the authenticated organization", () => {
    expect(route).toContain('.eq("organization_id", org.orgId)');
    expect(route).toContain('organization_id: org.orgId');
    expect(runtime).toContain("where organization_id = $1");
  });

  it("does not support arbitrary find/replace in payload", () => {
    expect(route).toContain("z.enum(STYLE_ADJUSTMENTS)");
    expect(route).toContain(".strict()");
    expect(route).not.toMatch(/find|replace|regex|pattern/i);
  });

  it("does not use service role in a user route", () => {
    expect(route).toContain('createClient()');
    expect(route).not.toMatch(/service.?role|createAdminClient|supabaseAdmin/i);
  });
});
