import { describe, expect, it } from "vitest";

import { decideSignupInvitation } from "@/lib/auth/invitation-in-signup";
import { signInviteToken, verifyInviteToken } from "@/lib/auth/invite-token";

const ORG = "22222222-2222-4222-8222-222222222222";

function token(email: string, expInSeconds = Math.floor(2_000_000_000)) {
  return signInviteToken({
    invite_id: "11111111-1111-4111-8111-111111111111",
    email,
    organization_id: ORG,
    role: "agent",
    exp: expInSeconds,
  });
}

describe("decidirConviteDoSignup", () => {
  it("positive control: signing and verification work", () => {


    expect(verifyInviteToken(token("alguem@empresa.test"))).not.toBeNull();
  });

  it("without an invitation in metadata, the normal path creates its own organization", () => {
    expect(decideSignupInvitation({ email: "novo@empresa.test" })).toEqual({
      tipo: "provisionar",
    });
    expect(decideSignupInvitation({ email: "novo@empresa.test", user_metadata: {} })).toEqual({
      tipo: "provisionar",
    });
  });

  it("a valid same-email invitation does NOT provision: goes to acceptance", () => {
    const t = token("convidado@empresa.test");
    const d = decideSignupInvitation({
      email: "convidado@empresa.test",
      user_metadata: { invite_token: t },
    });
    expect(d.tipo).toBe("convite");
    if (d.tipo === "convite") {
      expect(d.token).toBe(t);
      expect(d.payload.organization_id).toBe(ORG);
    }
  });

  it("case and whitespace do not matter: the email is the same", () => {
    const d = decideSignupInvitation({
      email: "  Convidado@Empresa.Test ",
      user_metadata: { invite_token: token("convidado@empresa.test") },
    });
    expect(d.tipo).toBe("convite");
  });

  it("ANOTHER person token is rejected: never joins their organization", () => {
    const d = decideSignupInvitation({
      email: "atacante@outro.test",
      user_metadata: { invite_token: token("vitima@empresa.test") },
    });
    expect(d).toEqual({ tipo: "recusar", motivo: "email_divergente" });
  });

  it("an expired token is rejected and NEVER falls through to provisioning", () => {


    const d = decideSignupInvitation({
      email: "convidado@empresa.test",
      user_metadata: { invite_token: token("convidado@empresa.test", 1) },
    });
    expect(d).toEqual({ tipo: "recusar", motivo: "token_invalido" });
  });

  it("a tampered token is rejected and NEVER falls through to provisioning", () => {
    const t = token("convidado@empresa.test");
    const tampered = `${t.slice(0, -3)}xyz`;
    const d = decideSignupInvitation({
      email: "convidado@empresa.test",
      user_metadata: { invite_token: tampered },
    });
    expect(d).toEqual({ tipo: "recusar", motivo: "token_invalido" });
  });

  it("garbage metadata instead of a token neither becomes an invitation nor crashes", () => {
    for (const garbage of [42, null, {}, [], "   "]) {
      expect(decideSignupInvitation({ email: "a@b.test", user_metadata: { invite_token: garbage } })).toEqual(
        { tipo: "provisionar" },
      );
    }
  });
});
