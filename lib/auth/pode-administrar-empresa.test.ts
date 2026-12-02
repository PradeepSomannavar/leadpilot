import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { podeAdministrarEmpresa } from "@/lib/auth/pode-administrar-empresa";
import type { ActiveOrg, Role } from "@/lib/auth/types";
import type { SupportContext } from "@/lib/impersonate/support";

const ORG_ID = "22222222-2222-4222-8222-222222222222";

function org(role: Role): ActiveOrg {
  return { orgId: ORG_ID, name: "Org", role };
}

function support(accessMode: SupportContext["access_mode"]): SupportContext {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    organization_id: ORG_ID,
    actor_user_id: "33333333-3333-4333-8333-333333333333",
    auth_session_id: "44444444-4444-4444-8444-444444444444",
    previous_organization_id: null,
    expires_at: "2099-01-01T00:00:00Z",
    name: "Suporte",
    locale: null,
    access_mode: accessMode,
    status: "active",
  };
}

describe("podeAdministrarEmpresa", () => {
  it("allows platform super-admin outside a support session", () => {
    expect(
      podeAdministrarEmpresa({ is_platform_admin: true, platform_admin_scope: "full", support: null }, org("viewer")),
    ).toBe(true);
  });

  it("a platform admin without full scope has no shortcut: uses org role (#1987)", () => {
    for (const scope of ["support_readonly", null] as const) {
      for (const role of ["viewer", "agent", "ai_operator", "manager"] as Role[]) {
        expect(
          podeAdministrarEmpresa(
            { is_platform_admin: true, platform_admin_scope: scope, support: null },
            org(role),
          ),
          `scope=${scope} role=${role}`,
        ).toBe(false);
      }
      expect(
        podeAdministrarEmpresa(
          { is_platform_admin: true, platform_admin_scope: scope, support: null },
          org("admin"),
        ),
        `scope=${scope} role=admin`,
      ).toBe(true);
    }
  });

  it("denies anyone who is neither platform admin nor org admin", () => {
    for (const role of ["viewer", "agent", "ai_operator", "manager"] as Role[]) {
      expect(
        podeAdministrarEmpresa({ is_platform_admin: false, support: null }, org(role)),
        `role=${role}`,
      ).toBe(false);
    }
  });

  it("allows tenant admin even without platform admin status", () => {
    expect(
      podeAdministrarEmpresa({ is_platform_admin: false, support: null }, org("admin")),
    ).toBe(true);
  });

  it("support sessions cannot use the platform shortcut: use effective role", () => {

    expect(
      podeAdministrarEmpresa({ is_platform_admin: true, platform_admin_scope: "full", support: support("full") }, org("admin")),
    ).toBe(true);

    expect(
      podeAdministrarEmpresa(
        { is_platform_admin: true, platform_admin_scope: "full", support: support("full") },
        org("viewer"),
      ),
    ).toBe(false);
  });

  it("denies read-only support sessions", () => {


    expect(
      podeAdministrarEmpresa(
        { is_platform_admin: true, platform_admin_scope: "full", support: support("support_readonly") },
        org("viewer"),
      ),
    ).toBe(false);
  });
});

describe("single rule (server-action codemod)", () => {
  const SPELLINGS = [
    /!\w+\.is_platform_admin\s*&&\s*ROLE_RANK/,
    /!\s*\(\w+\.is_platform_admin\s*&&\s*!\w+\.support\)/,
    /!==\s*"admin"\s*&&\s*!\w+\.is_platform_admin/,
    /!\w+\.is_platform_admin\s*&&\s*!/,

    /escreveComoPlatformAdmin\(\w+\)[\s\S]{0,80}?ROLE_RANK/,
    /ROLE_RANK[^;]{0,80}?escreveComoPlatformAdmin\(/,
    /!==\s*"admin"\s*&&\s*!\s*escreveComoPlatformAdmin\(/,
  ];

  it("handwritten forms before and after #1987 no longer appear in app/actions", () => {
    const root = join(process.cwd(), "app", "actions");
    const files: string[] = [];
    const stack = [root];
    while (stack.length > 0) {
      const current = stack.pop()!;
      for (const input of readdirSync(current, { withFileTypes: true })) {
        const path = join(current, input.name);
        if (input.isDirectory()) stack.push(path);
        else if (input.name.endsWith(".ts")) files.push(path);
      }
    }
    const offenders = files
      .map((path) => ({ caminho: path, corpo: readFileSync(path, "utf8") }))
      .filter(({ corpo: body }) => SPELLINGS.some((r) => r.test(body)));
    expect(
      offenders.map(({ caminho: path, corpo: body }) => `${path}: ${body.match(/.{0,60}(?:is_platform_admin|escreveComoPlatformAdmin).{0,60}/)?.[0] ?? ""}`),
    ).toEqual([]);
  });
});