import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

import { createAdminClient } from "@/lib/supabase/admin";

import { ApiTokenError, resolveApiToken } from "@/lib/mcp/auth";

const SPEC_01 = readFileSync(
  join(process.cwd(), "docs/specs/01-spec-platform-base.md"),
  "utf8",
);
const SPEC_11 = readFileSync(
  join(process.cwd(), "docs/specs/11-spec-mcp-server-internal.md"),
  "utf8",
);
const EMISSAO = readFileSync(
  join(process.cwd(), "app/api/v1/settings/api-tokens/route.ts"),
  "utf8",
);
const EMISSAO_OF_ORG = readFileSync(
  join(process.cwd(), "lib/tenants/api-key.ts"),
  "utf8",
);


async function reasonOf(plaintext: string): Promise<ApiTokenError["reason"]> {
  try {
    await resolveApiToken(plaintext);
  } catch (err) {
    if (err instanceof ApiTokenError) return err.reason;
    throw err;
  }
  throw new Error("resolveApiToken aceitou um token onde a recusa era esperada");
}

beforeEach(() => {
  vi.mocked(createAdminClient).mockReturnValue({
    from: () => {
      const c: Record<string, unknown> = {};
      c.select = () => c;
      c.eq = () => c;
      c.maybeSingle = async () => ({ data: null, error: null });
      return c;
    },
  } as never);
});

describe("server token format", () => {
  it("validation requires `dsk_` and rejects the old spec prefix as malformed", async () => {

    expect(await reasonOf("tok_live_a3f9b2c4d5e6f7g8h9i0j1k2l3m4n5o6")).toBe("malformed");
    expect(await reasonOf("sk-livre-de-prefixo")).toBe("malformed");


    expect(await reasonOf("dsk_a3f9b2c4_segredo")).toBe("not_found");
  });

  it("the TWO emission ports mount `dsk_` + 8 hex + `_` + secret", () => {
    for (const [name, text] of [
      ["rota de api_tokens", EMISSAO],
      ["rotateIntegrationApiKey", EMISSAO_OF_ORG],
    ] as const) {
      expect(text, `${name}: o prefixo emitido não é o dsk_ de 12 chars`).toContain(
        'const prefix = `dsk_${randomBytes(4).toString("hex")}`',
      );
      expect(text, `${name}: o segredo não é base64url de 32 bytes`).toContain(
        'randomBytes(32).toString("base64url")',
      );
    }
  });

  it("Spec 01 declares the implemented format and no longer declares the old prefix", () => {
    expect(SPEC_01).toContain("**Formato do plaintext**: `dsk_");
    expect(SPEC_01).toContain("primeiros 12 chars (`dsk_");
    expect(SPEC_01).not.toContain("tok_");

    expect(SPEC_01).toContain("Por que o prefixo NÃO carrega ambiente");
  });

  it("Spec 11 declares `dsk_` in the MCP bearer and no longer declares the old prefix", () => {
    expect(SPEC_11).toContain("Bearer token (`dsk_...`)");
    expect(SPEC_11).toContain("Token plain prefix `dsk_`");
    expect(SPEC_11).not.toContain("tok_");
  });
});
