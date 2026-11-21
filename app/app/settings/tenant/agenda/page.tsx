import { CabecalhoDaSubTela } from "@/components/settings/CabecalhoDaSubTela";
import { tituloDaAgenda } from "@/lib/agenda/apresentacao";
import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { traduzir } from "@/lib/i18n/dicionario";
import { ROLE_RANK } from "@/lib/auth/types";
import { createClient } from "@/lib/supabase/server";
import { clientePelaAgendaLigado, colegasPodemMexerNaAgendaLigado, meetAbertoLigado } from "@/lib/schemas/settings";
import { listSelectableChannels } from "@/lib/channels/selectable";
import { rotuloDoEstadoDoCanal } from "@/lib/channels/estado";
import { rotulosDosResponsaveisDaAgenda } from "@/lib/agenda/rotulos-dos-responsaveis";
import { rotuloDoResponsavel } from "@/lib/agenda/identidade-do-responsavel";
import { modelosQueOLembreteEnvia } from "@/lib/agenda/lembrete-por-modelo";
import { COLUNAS_DO_TIPO_DE_AGENDAMENTO } from "@/lib/agenda/consulta";

import { TiposDeAgendamentoClient, type TipoRow } from "./_client";

export const dynamic = "force-dynamic";

/** TIPOS DE AGENDAMENTO — a configuração que o produto prometia e não tinha. */
export default async function TiposDeAgendamentoPage() {
  const user = await requireAuth();
  // `t` local em vez do hook: esta página é componente de SERVIDOR, e lá o
  // idioma vem resolvido em `user.idioma` (a cadeia pessoa → organização → …
  const t = (texto: string) => traduzir(texto, user.idioma);
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");
  // `viewer` vê a lista (é informação de operação: quanto dura uma consulta);
  const podeEditar =
    (user.is_platform_admin && !user.support) || ROLE_RANK[activeOrg.role] >= ROLE_RANK.manager;

  const supabase = await createClient();
  // ⚠️ O `error` NÃO é descartável, e descartá-lo já mentiu para quem opera.
  const [
    { data: tipos, error: erroTipos },
    { data: pessoas },
    { data: org },
    { data: canais, error: erroCanais },
    { data: modelos, error: erroModelos },
  ] = await Promise.all([
    supabase
      .from("calendar_event_types")
      .select(COLUNAS_DO_TIPO_DE_AGENDAMENTO)
      .eq("organization_id", activeOrg.orgId)
      .order("is_active", { ascending: false })
      .order("name"),
    supabase
      .from("user_organizations")
      .select("user_id, role")
      .eq("organization_id", activeOrg.orgId)
      .is("revoked_at", null),
    // A regra "Clientes pela agenda" mora em `organizations.settings.crm`. LER
    // pela sessão funciona (a policy de leitura é de membro);
    supabase.from("organizations").select("settings").eq("id", activeOrg.orgId).maybeSingle(),
    listSelectableChannels(supabase, activeOrg.orgId)
      .then((data) => ({ data, error: null }))
      .catch((error: unknown) => ({
        data: [],
        error: { message: error instanceof Error ? error.message : String(error) },
      })),
    // Os modelos aprovados que o lembrete consegue mandar fora da janela de 24 h.
    modelosQueOLembreteEnvia(supabase, activeOrg.orgId)
      .then((data) => ({ data, error: null }))
      .catch((error: unknown) => ({
        data: [],
        error: { message: error instanceof Error ? error.message : String(error) },
      })),
  ]);

  // A consulta acima já restringiu os IDs à organização ativa e a membros não revogados.
  // Nome válido primeiro; sem nome, e-mail do mesmo usuário. Não chamar a rota ampla da equipe.
  const identidades = await rotulosDosResponsaveisDaAgenda((pessoas ?? []).map((p) => String(p.user_id)), t);

  return (
    <div className="flex h-full flex-col gap-6 p-6">
      <CabecalhoDaSubTela titulo={tituloDaAgenda(org?.settings) ?? t("Appointments")} idioma={user.idioma}>
        <p className="mt-1 text-sm text-text-muted">
          {t(
            "What can be booked, how long it takes, and who attends. This is what the booking screen and the AI agent offer the client.",
          )}
        </p>
      </CabecalhoDaSubTela>
      <TiposDeAgendamentoClient
        tituloDaAgenda={tituloDaAgenda(org?.settings)}
        tiposIniciais={(tipos ?? []) as TipoRow[]}
        erroCanais={erroCanais ? erroCanais.message : null}
        canais={canais.map((c) => ({
          id: c.id,
          nome: `${t(c.display_name)}${c.phone_number && c.display_name !== c.phone_number ? ` · ${c.phone_number}` : ""}${c.status === "WORKING" ? "" : ` · ${rotuloDoEstadoDoCanal(c.status, t)}`}`,
        }))}
        erroModelos={erroModelos ? erroModelos.message : null}
        // O rótulo leva o número dono: o modelo só sai por ele. Modelo de número
        // que não está mais entre os canais da organização não é oferecido.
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
            rotuloDoResponsavel(String(p.user_id), identidades.get(String(p.user_id))?.display_label, null, t),
        }))}
        usuarioAtualId={user.id}
        podeConfigurarGoogle={ROLE_RANK[activeOrg.role] >= ROLE_RANK.agent}
        podeEditar={podeEditar}
        clientePelaAgendaLigado={clientePelaAgendaLigado(org?.settings)}
        // A OPÇÃO DA AGENDA (migration 0343, issue #978): LIGADA por padrão, e a
        // régua de "ligado" é a ausência da chave — quem já instalou está no …
        colegasPodemMexerNaAgendaLigado={colegasPodemMexerNaAgendaLigado(org?.settings)}
        // `manager` aqui, e não o `admin` de clientes: esta é regra da AGENDA, a
        // mesma tela dos prazos, e não reescreve dado nenhum. A RPC cobra de novo.
        podeMudarAgendaDosColegas={ROLE_RANK[activeOrg.role] >= ROLE_RANK.manager}
        // `admin`, e não `manager` como os prazos ao lado: ligar reescreve as
        // etiquetas de todo contato com histórico. A RPC cobra de novo.
        podeLigarClientePelaAgenda={ROLE_RANK[activeOrg.role] >= ROLE_RANK.admin}
        // A opção da issue #2063 (migration 0648): DESLIGADA por padrão, e
        // só o `true` explícito liga — a mesma régua de `meetAbertoLigado`.
        meetAbertoLigado={meetAbertoLigado(org?.settings)}
        // `manager` como a irmã ao lado: é regra da AGENDA e não reescreve
        // dado nenhum. A RPC cobra de novo.
        podeMudarMeetAberto={ROLE_RANK[activeOrg.role] >= ROLE_RANK.manager}
      />
    </div>
  );
}
