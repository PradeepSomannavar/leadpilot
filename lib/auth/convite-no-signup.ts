
import { verifyInviteToken, type InvitePayload } from "@/lib/auth/invite-token";

export type DecisaoDeSignup =

  | { tipo: "convite"; token: string; payload: InvitePayload }
  /** Ninguém o convidou: caminho normal, ganha a própria organização. */
  | { tipo: "provisionar" }
  /** Havia convite e ele não vale. Não provisiona — ver abaixo. */
  | { tipo: "recusar"; motivo: "token_invalido" | "email_divergente" };

interface ConfirmedUser {
  email?: string | null;
  user_metadata?: Record<string, unknown> | null;
}

function normalize(email: string | null | undefined): string {
  return (email ?? "").trim().toLowerCase();
}

export function decidirConviteDoSignup(
  user: ConfirmedUser,

  invitationToken?: string | null,
): DecisaoDeSignup {
  const raw = invitationToken?.trim() || user.user_metadata?.["invite_token"];

  if (typeof raw !== "string" || raw.trim() === "") return { tipo: "provisionar" };

  const payload = verifyInviteToken(raw);

  if (!payload) return { tipo: "recusar", motivo: "token_invalido" };

  // A autoridade: o e-mail do convite tem de ser o e-mail que o provedor de auth
  // confirmou. Sem isto, o token de outra pessoa vira porta de entrada.
  if (normalize(payload.email) !== normalize(user.email)) {
    return { tipo: "recusar", motivo: "email_divergente" };
  }

  return { tipo: "convite", token: raw, payload };
}
