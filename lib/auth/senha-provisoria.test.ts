import { describe, expect, it } from "vitest";

import {
  CODIGO_SENHA_PROVISORIA,
  organizationsWithTemporaryPassword,
  hasPendingTemporaryPassword,
} from "@/lib/auth/temporary-password";
import type { AuthUser } from "@/lib/auth/types";

const ORG_A = "11111111-1111-4111-8111-111111111111";
const ORG_B = "22222222-2222-4222-8222-222222222222";

function user(orgs: Array<{ id: string; senha_provisoria?: boolean }>): Pick<AuthUser, "support" | "organizations"> {
  return {
    organizations: orgs.map((o) => ({
      organization_id: o.id,
      organization_name: "Org",
      role: "agent" as const,
      org_status: "active",
      senha_provisoria: o.senha_provisoria,
    })),
  };
}

describe("senhaProvisoriaPendente", () => {
  it("invitees without the marker need not change passwords", () => {
    expect(hasPendingTemporaryPassword(user([{ id: ORG_A }]))).toBe(false);
    expect(hasPendingTemporaryPassword(user([{ id: ORG_A, senha_provisoria: false }]))).toBe(false);
  });

  it("admin-created users must change passwords", () => {
    const u = user([{ id: ORG_A, senha_provisoria: true }]);
    expect(hasPendingTemporaryPassword(u)).toBe(true);
  });

  it("the obligation belongs to the PERSON: accepting another-company invitation does not waive it", () => {


    const u = user([
      { id: ORG_A, senha_provisoria: true },
      { id: ORG_B, senha_provisoria: false },
    ]);
    expect(hasPendingTemporaryPassword(u)).toBe(true);
    expect(organizationsWithTemporaryPassword(u)).toEqual([ORG_A]);
  });

  it("support sessions are never gated", () => {
    const u = {
      ...user([{ id: ORG_A, senha_provisoria: true }]),


      support: { status: "active" } as unknown as AuthUser["support"],
    };
    expect(hasPendingTemporaryPassword(u)).toBe(false);
    expect(organizationsWithTemporaryPassword(u)).toEqual([]);
  });

  it("the refusal code is stable: screen and client depend on it", () => {
    expect(CODIGO_SENHA_PROVISORIA).toBe("password_change_required");
  });
});
