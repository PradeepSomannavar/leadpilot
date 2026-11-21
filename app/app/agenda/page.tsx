import { tituloDaAgenda } from "@/lib/agenda/apresentacao";
import { redirect } from "next/navigation";
import { headers } from "next/headers";

import {
  enderecoDeRetorno,
  faltaParaConectarOGoogle,
  googleEstaConfigurado,
  origemLocalDosCabecalhos,
} from "@/lib/agenda/google/config";
import { funisComCamposDeData } from "@/lib/agenda/datas-dos-negocios";
import { lerEscolhaDaCamada } from "@/lib/agenda/preferencia-da-camada";
import { donosDaAgenda } from "@/lib/agenda/donos-da-agenda";
import { lerOcupacaoExterna } from "@/lib/agenda/ocupacao-externa";
import { PROVEDOR_GOOGLE } from "@/lib/agenda/tipos";
import { requireAuth, resolveActiveOrg, metadadosDaSessao } from "@/lib/auth/server";
import { diaDeHojeNoFuso, semanaSemente } from "@/lib/agenda/semana-semente";
import { fusoUtilizavel } from "@/lib/tempo/fusos";
import { nomeDoContato, type ContatoNomeavel } from "@/lib/contacts/rotulo-do-contato";
import { logger } from "@/lib/logger";
import { ROLE_RANK } from "@/lib/auth/types";
import { createClient } from "@/lib/supabase/server";

import type { Agendamento as AgendamentoDaTela } from "@/components/agenda/tipos";

import { AgendaClient } from "./_client";

export const dynamic = "force-dynamic";

/** A Agenda. */
/**
 * O embed do PostgREST devolve objeto quando a FK é para-um e array quando o
 * gerador de tipos não consegue provar isso.
 */
function contatoDoEmbed(c: ContatoNomeavel | ContatoNomeavel[] | null): string | undefined {
  return nomeDoContato(Array.isArray(c) ? (c[0] ?? null) : c) ?? undefined;
}

export default async function AgendaPage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");
  const cabecalhos = await headers();
  const origemLocal = origemLocalDosCabecalhos(cabecalhos);

  // `user.timezone` e não `user_metadata.timezone`: o AuthUser deste projeto
  // não expõe o metadata cru — ele extrai o que toda tela precisa no primeiro …
  const fusoDeApresentacao = user.timezone ?? null;

  // Resolvido no SERVIDOR: `GOOGLE_CALENDAR_*` é env de servidor e não pode
  // atravessar para o cliente.
  /**
   * A SEMENTE vem do servidor, e não de um hook — porque a rota de leitura ainda
   * não existe.
   */
  const supabase = await createClient();

  /** O RELÓGIO É DA ORGANIZAÇÃO — decisão do dono do produto (2026-09-20, #1350): */
  const fusoDaAgenda = fusoUtilizavel(activeOrg.timezone);
  const { de: inicio, ate: fim } = semanaSemente(new Date(), fusoDaAgenda);
  /** A data de hoje NO FUSO DA ORGANIZAÇÃO, para o cliente ancorar na mesma. */
  const hojeNaOrganizacao = diaDeHojeNoFuso(new Date(), fusoDaAgenda);

  // `.eq("organization_id", activeOrg.orgId)` em TODA consulta desta página, e
  // não só a RLS.
  const [{ data: tipos }, { data: linhas }, { data: apresentacao }, { data: funis }] = await Promise.all([
    supabase
      .from("calendar_event_types")
      .select(
        "id, name, duration_minutes, location_kind, location_details, is_active, default_owner_user_id, service_enabled, booking_mode",
      )
      .eq("organization_id", activeOrg.orgId)
      .eq("is_active", true)
      .order("name"),
    supabase
      .from("calendar_appointments")
      .select(
        "id, revision, title, starts_at, ends_at, status, owner_user_id, team_guest_user_ids, contact_id, event_type_id, location_kind, contacts(name, display_name)",
      )
      .eq("organization_id", activeOrg.orgId)
      .gte("starts_at", inicio.toISOString())
      .lt("starts_at", fim.toISOString())
      .order("starts_at"),
    supabase.from("organizations").select("settings").eq("id", activeOrg.orgId).maybeSingle(),
    // Só `id`, `name` e `settings`: os campos de data moram em `settings.fields`,
    // e é deles que sai a lista de campos que a camada oferece.
    supabase
      .from("crm_pipelines")
      .select("id, name, settings")
      .eq("organization_id", activeOrg.orgId)
      .eq("is_archived", false)
      .order("position"),
  ]);

  /** A OCUPAÇÃO QUE VEM DO GOOGLE — o que o dono cria lá e não via aqui. */
  // Leitura ÚNICA da ocupação da tela (`lib/agenda/ocupacao-externa`) — a mesma
  // que a rota faz.
  const { donos, erro: erroDosDonos } = await donosDaAgenda(activeOrg.orgId);
  if (erroDosDonos) {
    logger.warn("[agenda.page] donos da agenda não vieram", { erro: erroDosDonos });
  }

  const { blocos: externos } = await lerOcupacaoExterna(
    supabase,
    {
      organizationId: activeOrg.orgId,
      de: inicio.toISOString(),
      ate: fim.toISOString(),
    },
    donos,
  );

  // QUAL conta está conectada — o prop existia no cartão e NUNCA era passado,
  // então o ramo "Agenda conectada" era código morto e o botão "Conectar Google" …
  const { data: conexoes } = await supabase
    .from("calendar_connections")
    .select("account_email, status")
    .eq("organization_id", activeOrg.orgId)
    .eq("user_id", user.id)
    // ⚠️ A CONSTANTE, e não o literal. Isto era `.eq("provider", "google")` — um
    // valor que o CHECK de `calendar_connections` PROÍBE existir, então a
    // consulta casava zero linhas SEMPRE. O efeito na tela: `contaConectada`
    // vinha `null`, o ramo "Agenda conectada" do cartão nunca entrava, e o botão
    // "Conectar Google" continuava aparecendo depois de a pessoa já ter
    // conectado. Ela reconectava, o ciclo repetia.
    .eq("provider", PROVEDOR_GOOGLE)
    .neq("status", "disconnected")
    .order("account_email");

  // `await`: a credencial pode vir do BANCO agora (migration 0201), não só do
  // `.env`.
  const googleConfigurado = await googleEstaConfigurado();
  const faltaNoGoogle = googleConfigurado ? [] : await faltaParaConectarOGoogle();

  // Os funis que declaram campo de data: a matéria-prima da camada, resolvida
  // aqui com a mesma régua que o Calendário do funil usa.
  const funisComDatas = funisComCamposDeData(
    (
      (funis ?? []) as Array<{
        id: string;
        name: string;
        settings: Record<string, unknown> | null;
      }>
    ).map((f) => ({ id: f.id, nome: f.name, settings: f.settings })),
  );

  /**
   * A ESCOLHA DA PESSOA (#4436), lida do `raw_user_meta_data` — e só quando há
   * camada a oferecer.
   */
  const escolhaDaCamada =
    funisComDatas.length > 0
      ? lerEscolhaDaCamada(await metadadosDaSessao(), funisComDatas)
      : undefined;

  return (
    <AgendaClient
      tituloDaAgenda={tituloDaAgenda(apresentacao?.settings)}
      // O fuso RESOLVIDO da organização: a régua da grade inteira.
      fusoDaAgenda={fusoDaAgenda}
      fusoDeApresentacao={fusoDeApresentacao}
      // A MESMA data que a semente acima usou. Sem isto, o cliente recalcula com
      // `new Date()` do navegador e a divergência volta INTEIRA — não só na …
      hojeNaOrganizacao={hojeNaOrganizacao}
      // QUEM ESTÁ LOGADO, do servidor. É o único jeito de a tela saber se o
      // dono da agenda é ela mesma:
      usuarioId={user.id}
      // A CAMADA "Datas dos negócios" (#3221) — os funis que declaram campo de
      // data do negócio, e só eles.
      funisComDatas={funisComDatas}
      // A escolha que a pessoa deixou (#4436): a camada volta ligada no funil
      // e no campo dela, em qualquer aparelho. Saneada logo acima.
      escolhaDaCamada={escolhaDaCamada}
      googleConfigurado={googleConfigurado}
      contaConectada={conexoes?.map((c) => c.account_email).join(", ") || null}
      enderecoDeRetorno={enderecoDeRetorno(origemLocal ?? undefined)}
      faltaNoGoogle={faltaNoGoogle}
      // SÓ para quem administra a INSTALAÇÃO. A tela do app OAuth vive em
      // `/admin` e faz `notFound()` para o resto — oferecer o link a quem não …
      linkDeConfiguracaoDoGoogle={
        user.is_platform_admin && !user.support ? "/admin/google" : undefined
      }
      // O piso da rota de marcar é `agent`; `viewer` — e o acompanhamento só de
      // leitura, que `resolveActiveOrg` resolve como `viewer` — levaria 403.
      podeMarcar={ROLE_RANK[activeOrg.role] >= ROLE_RANK.agent}
      tiposIniciais={(tipos ?? []).map((t) => ({
        id: t.id,
        nome: t.name,
        duracaoMin: t.duration_minutes,
        // Quem DE FATO atende este tipo. Sem isto a tela mostrava o primeiro da
        // lista de pessoas como responsável e marcava na agenda dele — enquanto …
        donoId: t.default_owner_user_id ?? null,
        servicoColetivo: t.service_enabled && t.booking_mode !== "individual",
        servico: t.service_enabled,
        // O LOCAL DE VERDADE. O `select` acima já trazia `location_kind` e
        // `location_details`, e o mapeamento os descartava — então o painel caía …
        localKind: t.location_kind ?? null,
        localDetalhes: t.location_details ?? null,
      }))}
      agendamentosIniciais={(
        (linhas ?? []).map((a) => ({
          id: a.id,
          revision: a.revision,
          titulo: a.title ?? "Appointment",
          responsavelId: a.owner_user_id ?? "",
          convidadosDaEquipe: a.team_guest_user_ids,
          tipoId: a.event_type_id,
          comeca: a.starts_at,
          termina: a.ends_at,
          origem: "ui" as const,
          situacao: a.status as "confirmed",
          // "com quem" é a promessa do subtítulo desta tela, e era a única parte
          // dela que o servidor não entregava:
          quemSeraAtendido: contatoDoEmbed(a.contacts),
        })) as AgendamentoDaTela[]
      ).concat(
        /** A ocupação do Google entra na MESMA lista, com `origem: "google_sync"`. */
        externos.map((e) => {
          return {
            id: e.id,
            titulo: "Busy",
            responsavelId: e.donoId ?? "",
            comeca: e.iniciaEm,
            termina: e.terminaEm,
            origem: "google_sync" as const,
            situacao: "confirmed" as const,
          };
        }) as AgendamentoDaTela[],
      )}
    />
  );
}
