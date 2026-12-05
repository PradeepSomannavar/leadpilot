/** Calendar › **Appointment alert** (`/app/agenda/avisos`). */
import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { translate } from "@/lib/i18n/dicionario";

import { AvisoDeAgendamento } from "./_components/AvisoDeAgendamento";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Appointment alert" };

export default async function AvisoDeAgendamentoPage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");
  if (!(user.is_platform_admin && !user.support) && ROLE_RANK[activeOrg.role] < ROLE_RANK.admin) {
    redirect("/403");
  }
  const idioma = user.idioma;

  return (
    <div className="flex h-full flex-col gap-6 p-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">{translate("Appointment alert", idioma)}</h1>
        <p className="text-sm text-muted-foreground">
          {translate(
            "Get each booked, rescheduled or canceled appointment on WhatsApp, and at 7 a.m. the day's summary.",
            idioma,
          )}
        </p>
      </header>
      <AvisoDeAgendamento />
    </div>
  );
}
