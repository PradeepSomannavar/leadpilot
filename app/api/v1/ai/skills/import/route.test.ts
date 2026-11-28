// @vitest-environment node
//
// Real multipart (File/FormData) needs the Node realm — jsdom (the default for the
// project) has its own File/FormData that corrupts the body when passing through the
// NextRequest multipart parser (undici). Proven by isolating the roundtrip:
// jsdom FormData.set(nodeFile) coerces to the string "[object File]" (branding
// Symbol doesn't match across realms); with the real runtime's global File (Node), the
// roundtrip preserves the zip's exact bytes.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { pedidoComTamanho } from "@/tests/helpers/pedido-com-tamanho";
import { NextRequest } from "next/server";
import { zipSync, strToU8 } from "fflate";

import { requireRole } from "@/lib/auth/require-role";
import { audit } from "@/lib/audit";
import { importSkillPackage } from "@/lib/ai/skills/install";
import { fail } from "@/lib/api/wrappers";
import type { AuthUser } from "@/lib/auth/types";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn(() => ({})) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/ai/skills/db", () => ({ getSkillsPool: vi.fn(() => ({})) }));
vi.mock("@/lib/ai/skills/install", () => ({ importSkillPackage: vi.fn() }));

const ORG_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "11111111-1111-4111-8111-111111111111";

function makeZip(files: Record<string, string>): Uint8Array {
  const entries: Record<string, Uint8Array> = {};
  for (const [p, c] of Object.entries(files)) entries[p] = strToU8(c);
  return zipSync(entries);
}

const validSkillMd = `---
name: frete-gratis
description: Explica a política de frete grátis ao cliente.
matcher:
  any_keywords: [frete, entrega]
---
Quando o cliente perguntar sobre frete, confirme o CEP.`;

function mockAuthzOk() {
  const user: AuthUser = {
    id: USER_ID,
    email: "a@example.com",
    full_name: null,
    avatar_url: null,
    is_platform_admin: false,
    idioma: "en" as const,
    organizations: [{ organization_id: ORG_ID, organization_name: "Org", role: "manager" }],
  };
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user,
    org: { orgId: ORG_ID, name: "Org", role: "manager" },
  });
}

function postReq(zipBytes: Uint8Array, filename = "skill.zip") {
  const form = new FormData();
  form.set("file", new File([zipBytes as BlobPart], filename, { type: "application/zip" }));
  return pedidoComTamanho("http://localhost/api/v1/ai/skills/import", {
    method: "POST",
    body: form,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("POST /api/v1/ai/skills/import", () => {
  it("no auth → forwards authz.response", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: fail("unauthenticated", "Auth required.", 401, {}),
    });
    const { POST } = await import("./route");
    const res = await POST(await postReq(makeZip({ "SKILL.md": validSkillMd })));
    expect(res.status).toBe(401);
    expect(importSkillPackage).not.toHaveBeenCalled();
  });

  it("valid zip → importSkillPackage with the requireRole org, responds {name,version_id}, audits", async () => {
    mockAuthzOk();
    vi.mocked(importSkillPackage).mockResolvedValue({ versionId: "ver-1", name: "frete-gratis" });

    const { POST } = await import("./route");
    const res = await POST(await postReq(makeZip({ "SKILL.md": validSkillMd })));

    expect(res.status).toBe(201);
    const body = (await res.json()) as { data: { name: string; version_id: string } };
    expect(body.data).toEqual({ name: "frete-gratis", version_id: "ver-1" });
    expect(body).not.toHaveProperty("data.data");

    expect(importSkillPackage).toHaveBeenCalledTimes(1);
    const [, input] = vi.mocked(importSkillPackage).mock.calls[0]!;
    expect(input.organizationId).toBe(ORG_ID); // org ALWAYS from requireRole, never from the form
    expect(input.pkg.name).toBe("frete-gratis");

    expect(vi.mocked(audit)).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "ai.skill_imported",
        organizationId: ORG_ID,
        resourceId: "ver-1",
      }),
    );
  });

  it("invalid zip (no SKILL.md) → 422 with the parser's code, without calling importSkillPackage", async () => {
    mockAuthzOk();
    const { POST } = await import("./route");
    const res = await POST(await postReq(makeZip({ "leia.txt": "oi" })));

    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("skill_md_missing");
    expect(importSkillPackage).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("#4203: package wrapped in a top-level directory → 201, with the skill's paths (without the wrapper)", async () => {
    mockAuthzOk();
    vi.mocked(importSkillPackage).mockResolvedValue({ versionId: "ver-1", name: "frete-gratis" });

    const { POST } = await import("./route");
    const res = await POST(
      await postReq(
        makeZip({
          "humanizer-main/SKILL.md": validSkillMd,
          "humanizer-main/README.md": "# humanizer",
          "humanizer-main/references/tabela.md": "# Tabela de frete",
        }),
      ),
    );

    expect(res.status).toBe(201);
    const body = (await res.json()) as { data: { name: string; version_id: string } };
    expect(body.data).toEqual({ name: "frete-gratis", version_id: "ver-1" });
    const [, input] = vi.mocked(importSkillPackage).mock.calls[0]!;
    expect(input.pkg.files.map((f) => f.path)).toEqual(["references/tabela.md"]);
  });

  it("#4203: ambiguity (two top-level directories with SKILL.md) → 422 with the SAME code, without importing", async () => {
    mockAuthzOk();
    const { POST } = await import("./route");
    const res = await POST(
      await postReq(
        makeZip({
          "humanizer-main/SKILL.md": validSkillMd,
          "outra-skill/SKILL.md": validSkillMd,
        }),
      ),
    );

    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe("skill_md_missing");
    expect(body.error.message).toContain("outra-skill");
    expect(importSkillPackage).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("#4458: ecosystem SKILL.md (no matcher) → 201, with matcher {} delivered to the importer", async () => {
    mockAuthzOk();
    vi.mocked(importSkillPackage).mockResolvedValue({ versionId: "ver-1", name: "reescreve-prosa" });

    const withoutMatcher = `---
name: reescreve-prosa
description: Reescreve texto com cara de IA para soar como a pessoa que escreveu.
license: MIT
---
Reescreva o texto mantendo o que ele diz.`;

    const { POST } = await import("./route");
    const res = await POST(await postReq(makeZip({ "humanizer-main/SKILL.md": withoutMatcher })));

    expect(res.status).toBe(201);
    const [, input] = vi.mocked(importSkillPackage).mock.calls[0]!;
    expect(input.pkg.matcher).toEqual({});
    expect(input.pkg.matcher.any_keywords).toBeUndefined();
  });

  it("#4458: invalid matcher (any_keywords: [\"\"]) → 422 naming the field, without importing", async () => {
    mockAuthzOk();
    const invalido = `---
name: frete-gratis
description: Explica a política de frete grátis ao cliente.
matcher:
  any_keywords: [""]
---
corpo`;

    const { POST } = await import("./route");
    const res = await POST(await postReq(makeZip({ "SKILL.md": invalido })));

    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe("skill_frontmatter_invalid");
    expect(body.error.message).toContain("any_keywords");
    expect(importSkillPackage).not.toHaveBeenCalled();
  });

  it("'file' field missing → 400 invalid_request", async () => {
    mockAuthzOk();
    const form = new FormData();
    const req = await pedidoComTamanho("http://localhost/api/v1/ai/skills/import", {
      method: "POST",
      body: form,
    });
    const { POST } = await import("./route");
    const res = await POST(req);
    expect(res.status).toBe(400);
  });

  it("content-length > 6MB → 413 skill_upload_too_large before buffering", async () => {
    mockAuthzOk();
    const req = new NextRequest("http://localhost/api/v1/ai/skills/import", {
      method: "POST",
      headers: { "content-length": "7000000" },
      body: new FormData(), // never read — the guard rejects it first
    });
    const { POST } = await import("./route");
    const res = await POST(req);
    expect(res.status).toBe(413);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("skill_upload_too_large");
    expect(importSkillPackage).not.toHaveBeenCalled();
  });
});

// This test isolates the handler; support authority is exercised in its own suite.
vi.mock("@/lib/impersonate/support", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/impersonate/support")>(),
  requireSupportWrite: vi.fn(async () => null),
  authenticatedSessionId: vi.fn(async () => "f2200000-0000-4000-8000-000000000099"),
}));
