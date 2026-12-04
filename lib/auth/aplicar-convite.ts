import { cookies } from "next/headers";

import { audit } from "@/lib/audit";
import { cookieSecure } from "@/lib/supabase/cookie-secure";
import { invalidarUsuario } from "@/lib/auth/cache-curto";
import { createAdminClient } from "@/lib/supabase/admin";
import type { InvitePayload } from "@/lib/auth/invite-token";



export type ResultadoDoConvite =
  | { ok: true; membershipId: string; mudou: boolean }
  | { ok: false; motivo: "invalid_or_expired" | "internal_error" | "limite_do_plano" };

export async function aplicarConvite(params: {
  userId: string;
  payload: InvitePayload;
  requestId?: string | null;
}): Promise<ResultadoDoConvite> {
  const { userId, payload, requestId } = params;

  const admin = createAdminClient();

  // Convite REVOGADO na tela de Equipe. Sem linha, segue — ver o cabeçalho.
  const { data: invitationRow } = await admin
    .from("team_invites")
    .select("revoked_at")
    .eq("id", payload.invite_id)
    .eq("organization_id", payload.organization_id)
    .maybeSingle();
  if (invitationRow?.revoked_at) return { ok: false, motivo: "invalid_or_expired" };



  invalidarUsuario(userId);
  const { data: result, error } = await admin.rpc("fn_accept_team_invite", {
    p_interface_settings: payload.interface_settings ?? { preset: "completa" },
    p_user: userId,
    p_org: payload.organization_id,
    p_role: payload.role,
    p_invited_by: payload.invited_by ?? null,
    p_issued_at: payload.iat ? new Date(payload.iat * 1000).toISOString() : null,
    p_invited_at: new Date((payload.iat ?? payload.exp - 86400) * 1000).toISOString(),
  });

  if (error) {
    return {
      ok: false,
      // 42501 é a recusa da própria função (convite revogado ou posterior à
      // revogação) — não é falha de infraestrutura e não merece 500. …
      motivo:
        error.code === "42501"
          ? "invalid_or_expired"
          : error.code === "PT402"
            ? "limite_do_plano"
            : "internal_error",
    };
  }

  if (result.changed) {
    await audit({
      action: "member.accepted",
      actorUserId: userId,
      organizationId: payload.organization_id,
      resourceType: "membership",
      resourceId: result.id,
      metadata: { invite_id: payload.invite_id, role: payload.role },
      requestId: requestId ?? null,
    });
  }



  await admin
    .from("team_invites")
    .update({ accepted_at: new Date().toISOString(), accepted_by: userId })
    .eq("id", payload.invite_id)
    .eq("organization_id", payload.organization_id)
    .is("accepted_at", null)
    .is("revoked_at", null);



  (await cookies()).set("active_org", payload.organization_id, {
    httpOnly: true,
    sameSite: "strict",
    secure: cookieSecure(),
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });



  invalidarUsuario(userId);

  return { ok: true, membershipId: result.id as string, mudou: Boolean(result.changed) };
}
