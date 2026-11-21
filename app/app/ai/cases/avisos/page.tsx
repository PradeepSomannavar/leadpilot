/** IA › Acompanhar o agente › **Aviso no WhatsApp** (`/app/ai/cases/avisos`). */
import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { traduzir } from "@/lib/i18n/dicionario";
import { avisoDeTransferenciaLigado } from "@/lib/schemas/settings";
import { createClient } from "@/lib/supabase/server";

import { AvisoDeTransferencia } from "./_components/AvisoDeTransferencia";
import { AvisoNoWhatsApp } from "./_components/AvisoNoWhatsApp";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "WhatsApp alert" };

export default async function AvisoDeCasoPage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");
  // O MESMO gate da rota (`requireRole("admin")`) e da RLS de
  // `config_aviso_de_caso`.
  if (!(user.is_platform_admin && !user.support) && ROLE_RANK[activeOrg.role] < ROLE_RANK.admin) {
    redirect("/403");
  }
  const idioma = user.idioma;
  // A MESMA régua que o handoff e o handler aplicam: ausente = ligado.
  const supabase = await createClient();
  const { data } = await supabase.from("organizations").select("settings").eq("id", activeOrg.orgId).maybeSingle();
  const transferencias = avisoDeTransferenciaLigado(data?.settings);

  return (
    <div className="flex h-full flex-col gap-6 p-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">
          {traduzir("WhatsApp alert", idioma)}
        </h1>
        <p className="text-sm text-muted-foreground">
          {traduzir(
            "Choose a team number to receive a message every time the assistant gets stuck and needs a person.",
            idioma,
          )}
        </p>
      </header>
      <AvisoNoWhatsApp />
      <AvisoDeTransferencia ligada={transferencias} />
    </div>
  );
}
