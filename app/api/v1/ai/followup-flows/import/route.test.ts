import { beforeEach, describe, expect, it, vi } from "vitest";
import { requestWithSize } from "@/tests/helpers/request-with-size";
import { normalizeLanguage } from "@/lib/i18n/idiomas";
import { NextRequest } from "next/server";

const deps = vi.hoisted(() => ({ role: vi.fn(), support: vi.fn(), audit: vi.fn(), client: vi.fn(), admin: vi.fn(), modulo: vi.fn() }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: deps.role }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: deps.support }));
vi.mock("@/lib/audit", () => ({ audit: deps.audit }));
vi.mock("@/lib/supabase/server", () => ({ createClient: deps.client }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: deps.admin }));
vi.mock("@/lib/installation/modules", () => ({ isModuleEnabled: deps.modulo }));

import { POST } from "./route";

const authenticateAs = (locale: "pt-BR" | "es") =>
  deps.role.mockResolvedValue({
    ok: true,
    // The production auth layer normalizes a stored locale before the route sees it.
    user: { id: "u1", idioma: normalizeLanguage(locale) },
    org: { orgId: "11111111-1111-4111-8111-111111111111", role: "manager" },
  });

const importFlow = async (file: unknown) =>
  POST(
    await requestWithSize("http://localhost/api/v1/ai/followup-flows/import", {
      method: "POST",
      body: JSON.stringify({ file }),
      headers: { "content-type": "application/json" },
    }),
  );

const FILE_WITHOUT_GRAPH = { format: "followup_flow", version: 1, flow: { name: "X" } };

beforeEach(() => {
  vi.clearAllMocks();
  deps.support.mockResolvedValue(null);
});

describe("POST /followup-flows/import — English file errors for legacy locales", () => {
  it.each(["pt-BR", "es"] as const)("%s", async (locale) => {
    authenticateAs(locale);
    const res = await importFlow(FILE_WITHOUT_GRAPH);
    expect(res.status).toBe(422);
    const payload = (await res.json()) as { error: { code: string; details: { problemas: string[] } } };
    expect(payload.error.code).toBe("invalid_flow_file");
    expect(payload.error.details.problemas).toEqual([
      "flow.graph: Invalid input: expected object, received undefined",
    ]);
    expect(deps.client).not.toHaveBeenCalled();
    expect(deps.admin).not.toHaveBeenCalled();
  });
});

describe("POST /followup-flows/import — English request errors for legacy locales", () => {
  it.each(["pt-BR", "es"] as const)("%s", async (locale) => {
    authenticateAs(locale);
    const res = await POST(
      await requestWithSize("http://localhost/api/v1/ai/followup-flows/import", {
        method: "POST",
        body: JSON.stringify({ file: FILE_WITHOUT_GRAPH, name: 5 }),
        headers: { "content-type": "application/json" },
      }),
    );
    expect(res.status).toBe(422);
    const payload = (await res.json()) as { error: { code: string; details: { problemas: string[] } } };
    expect(payload.error.code).toBe("validation_failed");
    expect(payload.error.details.problemas).toEqual([
      "name: Invalid input: expected string, received number",
    ]);
  });
});
