import { SubpageHeader } from "@/components/settings/SubScreenHeader";
import { calendarTitle } from "@/lib/calendar/presentation";
import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { translate } from "@/lib/i18n/dicionario";
import { ROLE_RANK } from "@/lib/auth/types";
import { createClient } from "@/lib/supabase/server";
import { isCustomerByCalendarEnabled, isCalendarEditingByTeammatesEnabled, isOpenMeetEnabled } from "@/lib/schemas/settings";
import { listSelectableChannels } from "@/lib/channels/selectable";
import { channelStateLabel } from "@/lib/channels/state";
import { calendarOwnerLabels } from "@/lib/calendar/assignee-labels";
import { ownerLabel } from "@/lib/calendar/assignee-identity";
import { reminderSendTemplates } from "@/lib/calendar/reminder-by-template";
import { APPOINTMENT_TYPE_COLUMNS } from "@/lib/calendar/query";

import { AppointmentTypesClient, type AppointmentTypeRow } from "./_client";

export const dynamic = "force-dynamic";

export default async function AppointmentTypesPage() {
  const user = await requireAuth();
  const t = (texto: string) => translate(texto, user.idioma);
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");
  const podeEditar =
    (user.is_platform_admin && !user.support) || ROLE_RANK[activeOrg.role] >= ROLE_RANK.manager;

  const supabase = await createClient();
  const [
    { data: tipos, error: erroTipos },
    { data: pessoas },
    { data: org },
    { data: canais, error: erroCanais },
    { data: modelos, error: erroModelos },
  ] = await Promise.all([
    supabase
      .from("calendar_event_types")
      .select(APPOINTMENT_TYPE_COLUMNS)
      .eq("organization_id", activeOrg.orgId)
      .order("is_active", { ascending: false })
      .order("name"),
    supabase
      .from("user_organizations")
      .select("user_id, role")
      .eq("organization_id", activeOrg.orgId)
      .is("revoked_at", null),
    supabase.from("organizations").select("settings").eq("id", activeOrg.orgId).maybeSingle(),
    listSelectableChannels(supabase, activeOrg.orgId)
      .then((data) => ({ data, error: null }))
      .catch((error: unknown) => ({
        data: [],
        error: { message: error instanceof Error ? error.message : String(error) },
      })),
    reminderSendTemplates(supabase, activeOrg.orgId)
      .then((data) => ({ data, error: null }))
      .catch((error: unknown) => ({
        data: [],
        error: { message: error instanceof Error ? error.message : String(error) },
      })),
  ]);

  const identidades = await calendarOwnerLabels((pessoas ?? []).map((p) => String(p.user_id)), t);

  return (
    <div className="flex h-full flex-col gap-6 p-6">
      <SubpageHeader titulo={calendarTitle(org?.settings) ?? t("Appointments")} idioma={user.idioma}>
        <p className="mt-1 text-sm text-text-muted">
          {t(
            "What can be booked, how long it takes, and who attends. This is what the booking screen and the AI agent offer the client.",
          )}
        </p>
      </SubpageHeader>
      <AppointmentTypesClient
        tituloDaAgenda={calendarTitle(org?.settings)}
        tiposIniciais={(tipos ?? []) as AppointmentTypeRow[]}
        erroCanais={erroCanais ? erroCanais.message : null}
        canais={canais.map((c) => ({
          id: c.id,
          nome: `${t(c.display_name)}${c.phone_number && c.display_name !== c.phone_number ? ` · ${c.phone_number}` : ""}${c.status === "WORKING" ? "" : ` · ${channelStateLabel(c.status, t)}`}`,
        }))}
        erroModelos={erroModelos ? erroModelos.message : null}
        modelos={modelos.flatMap((m) => {
          const canal = canais.find((c) => c.id === m.channel_session_id);
          if (!canal) return [];
          return [{ id: m.id, nome: `${m.name} (${m.language}) · ${t(canal.display_name)}` }];
        })}
        erroDeLeitura={erroTipos ? erroTipos.message : null}
        pessoas={(pessoas ?? []).map((p) => ({
          id: String(p.user_id),
          papel: String(p.role),
          nome:
            ownerLabel(String(p.user_id), identidades.get(String(p.user_id))?.display_label, null, t),
        }))}
        usuarioAtualId={user.id}
        podeConfigurarGoogle={ROLE_RANK[activeOrg.role] >= ROLE_RANK.agent}
        podeEditar={podeEditar}
        clientePelaAgendaLigado={isCustomerByCalendarEnabled(org?.settings)}
        colegasPodemMexerNaAgendaLigado={isCalendarEditingByTeammatesEnabled(org?.settings)}
        podeMudarAgendaDosColegas={ROLE_RANK[activeOrg.role] >= ROLE_RANK.manager}
        podeLigarClientePelaAgenda={ROLE_RANK[activeOrg.role] >= ROLE_RANK.admin}
        meetAbertoLigado={isOpenMeetEnabled(org?.settings)}
        // dado nenhum. A RPC cobra de novo.
        podeMudarMeetAberto={ROLE_RANK[activeOrg.role] >= ROLE_RANK.manager}
      />
    </div>
  );
}
