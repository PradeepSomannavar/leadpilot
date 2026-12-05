import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { TestarClient } from "./_client";
import { translate } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

/** "Ver ele atender" — o passo que faltava no fim do wizard. */
export default async function TestarPage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/login");
  const idioma = user.idioma;

  const admin = createAdminClient();
  const { data: agente } = await admin
    .from("ai_agents")
    .select("id, name, published_version_id")
    .eq("organization_id", activeOrg.orgId)
    .eq("is_default", true)
    .maybeSingle();

  return (
    <div className="space-y-6">
      <header>
        <h2 className="text-2xl font-semibold tracking-tight">{translate("Watch it handle a chat", idioma)}</h2>
        <p className="text-sm text-muted-foreground">
          {translate(
            "Write as if you were a client. Nothing is sent through WhatsApp — it's just a rehearsal, between you and it.",
            idioma,
          )}
        </p>
      </header>
      <TestarClient
        nome={(agente?.name as string | undefined) ?? null}
        agenteId={(agente?.id as string | undefined) ?? null}
        versaoId={(agente?.published_version_id as string | null | undefined) ?? null}
      />
    </div>
  );
}
