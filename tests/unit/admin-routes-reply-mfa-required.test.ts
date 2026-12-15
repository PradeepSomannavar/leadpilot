// @vitest-environment node
import { readFileSync } from "node:fs";

import { getURLFromRedirectError } from "next/dist/client/components/redirect";
import { isRedirectError } from "next/dist/client/components/redirect-error";
import { NextRequest } from "next/server";
import ts from "typescript";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createClient } from "@/lib/supabase/server";

import { sourceFiles, relativePath } from "./helpers/scan-code";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

const header = vi.hoisted(() => ({ caminho: "/admin" }));
vi.mock("next/headers", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/headers")>()),
  headers: async () => new Headers({ "x-pathname": header.caminho }),
}));
vi.mock("@/lib/impersonate/support", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/impersonate/support")>()),
  requireSupportWrite: async () => null,
}));

const U = "11111111-1111-4111-8111-111111111111";
const INCIDENT = "33333333-3333-4333-8333-333333333333";
const row = { user_id: U, scope: "full", mfa_required: false, revoked_at: null };

function session(o: { fator: boolean; nivel: "aal1" | "aal2"; admin: unknown }) {
  const query: Record<string, unknown> = {};
  for (const m of ["select", "eq", "is"]) query[m] = () => query;
  query.maybeSingle = async () => ({ data: o.admin, error: null });
  vi.mocked(createClient).mockResolvedValue({
    from: () => query,
    auth: {
      getUser: async () => ({
        data: { user: { id: U, factors: o.fator ? [{ factor_type: "totp", status: "verified" }] : [] } },
        error: null,
      }),
      mfa: {
        listFactors: async () => ({
          data: { totp: o.fator ? [{ status: "verified" }] : [] },
          error: null,
        }),
        getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: o.nivel }, error: null }),
      },
    },
  } as unknown as Awaited<ReturnType<typeof createClient>>);
}

async function reading() {
  const { GET } = await import("@/app/api/v1/admin/users/route");
  return GET(new NextRequest("https://crm.exemplo/api/v1/admin/users"));
}

async function write() {
  const { POST } = await import("@/app/api/v1/admin/incidents/[id]/resolve/route");
  return POST(
    new NextRequest(`https://crm.exemplo/api/v1/admin/incidents/${INCIDENT}/resolve`, {
      method: "POST",
      body: JSON.stringify({ resolution_note: "resolvido no teste" }),
    }),
    { params: Promise.resolve({ id: INCIDENT }) },
  );
}

async function code(r: Response): Promise<[number, unknown]> {
  return [r.status, ((await r.json()) as { error?: { code?: string } }).error?.code];
}

beforeEach(() => {
  vi.clearAllMocks();
  header.caminho = "/admin";
});

describe("factor checked + aal1 session, platform policy turned off", () => {
  beforeEach(() => session({ fator: true, nivel: "aal1", admin: row }));

  it("read (GET) → 403 mfa_required", async () => {
    expect(await code(await reading())).toEqual([403, "mfa_required"]);
  });

  it("writing (POST) → 403 mfa_required", async () => {
    expect(await code(await write())).toEqual([403, "mfa_required"]);
  });

  it("on the SCREEN the same error is the Next redirect to the challenge, back to the page", async () => {
    header.caminho = "/admin/incidents/33333333-3333-4333-8333-333333333333";
    const { requirePlatformAdmin } = await import("@/lib/auth/requirePlatformAdmin");
    const error: unknown = await requirePlatformAdmin().then(() => null, (e: unknown) => e);
    expect(isRedirectError(error)).toBe(true);
    if (isRedirectError(error)) expect(getURLFromRedirectError(error)).toBe(
        `/login/mfa?next=${encodeURIComponent(header.caminho)}`,
      );
  });
});

describe("the other sides", () => {
  it("linked platform policy and aal1 session: read and write → mfa_required", async () => {
    session({ fator: false, nivel: "aal1", admin: { ...row, mfa_required: true } });
    expect(await code(await reading())).toEqual([403, "mfa_required"]);
    expect(await code(await write())).toEqual([403, "mfa_required"]);
  });

  it("control: anyone who is not a platform admin continues with forbidden, in both", async () => {
    session({ fator: true, nivel: "aal1", admin: null });
    expect(await code(await reading())).toEqual([403, "forbidden"]);
    expect(await code(await write())).toEqual([403, "forbidden"]);
  });

  it("control: factor proven in this session → the guard lets it pass", async () => {
    session({ fator: true, nivel: "aal2", admin: row });
    const { requirePlatformAdmin } = await import("@/lib/auth/requirePlatformAdmin");
    await expect(requirePlatformAdmin()).resolves.toMatchObject({ platformAdmin: { scope: "full" } });
  });
});

describe("fence: the guard's catch does not swallow the named refusal", () => {
  const GUARDS = new Set(["requirePlatformAdmin", "requirePlatformAdminWrite"]);
  const TRADUTORES = new Set([
    "platformAdminWriteFailure",
    "PlatformAdminWriteDenied",
  ]);

  function contem(inValue: ts.Node, names: Set<string>, onlyCall: boolean): boolean {
    let found = false;
    const visit = (n: ts.Node): void => {
      if (found) return;
      if (onlyCall && ts.isCallExpression(n) && ts.isIdentifier(n.expression) && names.has(n.expression.text)) found = true;
      if (!onlyCall && ts.isIdentifier(n) && names.has(n.text)) found = true;
      ts.forEachChild(n, visit);
    };
    visit(inValue);
    return found;
  }

  const routes = sourceFiles(["app/api"])
    .map((f) => f.replaceAll("\\", "/"))
    .filter((f) => f.endsWith("/route.ts"));
  const stored: { arquivo: string; traduz: boolean }[] = [];
  for (const file of routes) {
    const sf = ts.createSourceFile(file, readFileSync(file, "utf-8"), ts.ScriptTarget.Latest, true);
    const visit = (n: ts.Node): void => {
      if (ts.isTryStatement(n) && n.catchClause && contem(n.tryBlock, GUARDS, true)) {
        stored.push({ arquivo: relativePath(file), traduz: contem(n.catchClause, TRADUTORES, false) });
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }

  it("positive control: scan finds admin routes", () => {
    expect(stored.length).toBeGreaterThanOrEqual(30);
  });

  it("no catch returns forbidden on its own", () => {
    expect(stored.filter((g) => !g.traduz).map((g) => g.arquivo)).toEqual([]);
  });
});
