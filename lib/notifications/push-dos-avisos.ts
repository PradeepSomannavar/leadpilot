/** Push para o CELULAR dos avisos que pedem gente. */
import type { SupabaseClient } from "@supabase/supabase-js";

import { PAPEL_MINIMO_DA_CENTRAL, REFERENCIAS_DE_AVISO } from "@/lib/ai/inbox-destino";
import type { VisibilityMode } from "@/lib/auth/types";
import { traduzir } from "@/lib/i18n/dicionario";
import { normalizarIdioma, type Idioma } from "@/lib/i18n/idiomas";

import {
  entradasDeHoje,
  inicioDoDia,
  linhaDoDia,
  modoDeVisibilidade,
  tituloComValor,
  valorDoNegocio,
} from "./push-de-venda";
import { truncar, type PushPayload } from "./push_payload";
import { responsaveisDaConversa } from "./destinatarios-da-mensagem";
import { somDoAviso } from "./sons-da-org";
import type { DestinoDoPush } from "./web_push";

/** Sem destino próprio, o push abre a Central — onde o aviso está. */
const CENTRAL = "/app/ai/inbox";

/**
 * Idioma, fuso e visibilidade da organização: o push sai sem ninguém logado, o
 * fuso diz onde começa o "hoje" da soma do dia, e o `visibility_mode` decide …
 */
export async function organizacaoDoPush(
  admin: SupabaseClient,
  orgId: string,
): Promise<{ idioma: Idioma; fuso: string | null; visibilidade: VisibilityMode }> {
  const { data } = await admin
    .from("organizations")
    .select("locale, timezone, settings")
    .eq("id", orgId)
    .maybeSingle();
  const org = data as { locale?: string | null; timezone?: string | null; settings?: unknown } | null;
  return {
    idioma: normalizarIdioma(org?.locale ?? null),
    fuso: org?.timezone ?? null,
    visibilidade: modoDeVisibilidade(org?.settings ?? null),
  };
}

type Aviso = {
  id: string;
  kind: string;
  ref_kind: string | null;
  ref_id: string | null;
  title: string;
  body: string | null;
  para_user_id: string | null;
};

/**
 * O push de um aviso e para quem ele vai. `etapa` só existe na etapa que avisa
 * (#3981):
 */
export type PushDoAviso = {
  payload: PushPayload;
  para: DestinoDoPush;
  /** Para quem vai quando `para` não alcançou nenhum celular. */
  seNinguemRecebeu?: DestinoDoPush;
  etapa?: { leadId: string; daCarteira: PushPayload; semValor: PushPayload };
};

type Montagem = { payload: PushPayload; etapa?: PushDoAviso["etapa"] };

function destinoDaPassagem(item: Aviso): string {
  if (!item.ref_id) return CENTRAL;
  if (item.ref_kind === "conversation") return REFERENCIAS_DE_AVISO.conversation.href(item.ref_id);
  if (item.ref_kind === "contact") return REFERENCIAS_DE_AVISO.contact.href(item.ref_id);
  // A proposta rascunhada pela IA: o aviso pede uma pessoa, e o botão precisa
  // cair na proposta — o mesmo destino que a Central daria (`proposal`).
  if (item.ref_kind === "proposal") return REFERENCIAS_DE_AVISO.proposal.href(item.ref_id);
  return CENTRAL;
}

/**
 * O push de um aviso da Central e para quem ele vai, ou `null` quando o aviso
 * não vai ao celular. Lê o aviso do banco em vez de confiar no payload:
 */
export async function pushDoAvisoDaCentral(
  admin: SupabaseClient,
  orgId: string,
  itemId: string,
): Promise<PushDoAviso | null> {
  // ⚠️ Organização junto do id: o client é service-role e ignora RLS.
  const { data, error } = await admin
    .from("agent_inbox_items")
    .select("id, kind, ref_kind, ref_id, title, body, para_user_id")
    .eq("organization_id", orgId)
    .eq("id", itemId)
    .maybeSingle();
  // Ainda não enviamos nada: falha de leitura deve chegar ao dispatcher para
  // a retentativa do dreno. Retornar null consumiria o aviso como skipped.
  if (error) throw new Error(`Couldn't read the Hub notification: ${error.message}`);
  const item = data as Aviso | null;
  if (!item) return null;
  const montagem = await montarPush(admin, orgId, item);
  if (!montagem) return null;
  // Aviso com destinatário (`para_user_id`) vai a UMA pessoa, por fora da régua
  // de quem vê o negócio:
  if (item.para_user_id) {
    return {
      payload: montagem.etapa?.semValor ?? montagem.payload,
      para: { papelMinimo: PAPEL_MINIMO_DA_CENTRAL, soUsuario: item.para_user_id },
    };
  }
  const doTime: DestinoDoPush = { papelMinimo: PAPEL_MINIMO_DA_CENTRAL };
  const responsaveis = await responsaveisDaPassagem(admin, orgId, item);
  if (responsaveis.length > 0) {
    return {
      ...montagem,
      para: { papelMinimo: PAPEL_MINIMO_DA_CENTRAL, soUsuarios: responsaveis },
      seNinguemRecebeu: doTime,
    };
  }
  return { ...montagem, para: doTime };
}

/** Quem responde pela conversa da passagem. Vazio = o aviso é do time: */
async function responsaveisDaPassagem(admin: SupabaseClient, orgId: string, item: Aviso): Promise<string[]> {
  if (item.kind !== "handoff" || item.ref_kind !== "conversation" || !item.ref_id) return [];
  // ⚠️ Organização junto do id: o client é service-role e ignora RLS.
  const { data, error } = await admin
    .from("conversations")
    .select("assigned_to_user_id, contact_id, is_group")
    .eq("organization_id", orgId)
    .eq("id", item.ref_id)
    .maybeSingle();
  if (error) throw new Error(`Couldn't read the notification's conversation: ${error.message}`);
  const conversa = data as {
    assigned_to_user_id: string | null;
    contact_id: string | null;
    is_group: boolean | null;
  } | null;
  if (!conversa || conversa.is_group) return [];
  if (conversa.assigned_to_user_id || !conversa.contact_id) {
    return responsaveisDaConversa({ atribuidoA: conversa.assigned_to_user_id, donosDeNegocioAberto: [] });
  }
  const { data: negocios, error: erroDosNegocios } = await admin
    .from("crm_leads")
    .select("owner_user_id")
    .eq("organization_id", orgId)
    .eq("contact_id", conversa.contact_id)
    .eq("status", "open");
  if (erroDosNegocios) throw new Error(`Couldn't read the notification's deals: ${erroDosNegocios.message}`);
  return responsaveisDaConversa({
    atribuidoA: null,
    donosDeNegocioAberto: ((negocios ?? []) as Array<{ owner_user_id: string | null }>).map((n) => n.owner_user_id),
  });
}

async function montarPush(admin: SupabaseClient, orgId: string, item: Aviso): Promise<Montagem | null> {
  const som = somDoAviso(item);
  if (som === null) return null;
  const { idioma, fuso, visibilidade } = await organizacaoDoPush(admin, orgId);
  const tag = `aviso:${item.id}`;

  // Sem saldo no provedor: o título já nasceu no idioma da organização
  // (`espera-de-saldo.ts`); o corpo diz o remédio, que fica fora do CRM.
  if (item.kind === "other" && item.ref_kind === "ai_provider_credential") {
    const body = traduzir("Top up the balance in the provider's account: replies will go out on their own once it's back.", idioma);
    return {
      payload: {
        title: truncar(item.title),
        body,
        corpoSemPrevia: body,
        tag,
        href: REFERENCIAS_DE_AVISO.ai_provider_credential.href(),
      },
    };
  }

  // ⚠️ A proposta rascunhada pela IA é o ÚNICO aviso que carrega o nome de quem
  // é a contraparte, e isso é decisão do dono do produto, não esquecimento:
  if (item.kind === "proposta_pronta_para_revisao") {
    const body = traduzir("The AI prepared a proposal. Check it before sending.", idioma);
    return {
      payload: {
        title: truncar(item.title),
        body,
        corpoSemPrevia: body,
        tag,
        href: destinoDaPassagem(item),
      },
    };
  }

  if (som === "pessoa") {
    const body = traduzir("Open the conversation to reply to the client.", idioma);
    return {
      payload: {
        title: traduzir("The AI handed a conversation to the team", idioma),
        body,
        corpoSemPrevia: body,
        tag,
        href: destinoDaPassagem(item),
        tipo: "handoff",
      },
    };
  }

  // Etapa que avisa: título e corpo já nasceram no idioma da organização, só
  // com o nome da etapa (`lib/leads/aviso-de-etapa.ts`).
  let href = CENTRAL;
  let valor: ReturnType<typeof valorDoNegocio> = null;
  if (item.ref_kind === "lead" && item.ref_id) {
    const { data: lead } = await admin
      .from("crm_leads")
      .select("pipeline_id, value_cents, currency")
      .eq("organization_id", orgId)
      .eq("id", item.ref_id)
      .maybeSingle();
    const linha = lead as { pipeline_id?: string | null; value_cents?: number | null; currency?: string | null } | null;
    if (linha?.pipeline_id) href = REFERENCIAS_DE_AVISO.lead.href(item.ref_id, linha.pipeline_id);
    valor = valorDoNegocio(linha);
  }
  const fixo = truncar(item.body ?? "");
  const semValor: PushPayload = { title: truncar(item.title), body: fixo, corpoSemPrevia: fixo, tag, href, tipo: "stage_alert" };
  // Etapa sem negócio ligado (não deveria acontecer: `aviso-de-etapa` sempre
  // grava `ref_kind = 'lead'`) ou sem id: nada a dividir, sai o texto de antes.
  if (item.ref_kind !== "lead" || !item.ref_id) return { payload: semValor };
  const moeda = valor?.moeda ?? null;
  const hoje = await entradasDeHoje(admin, orgId, item.title, moeda, inicioDoDia(new Date(), fuso));
  const dia = linhaDoDia(traduzir("Today in this stage: {quantidade}", idioma), hoje, moeda);
  const ampla: PushPayload = {
    title: truncar(tituloComValor(item.title, valor)),
    body: dia ? truncar(dia) : fixo,
    corpoSemPrevia: fixo,
    tag,
    href,
    tipo: "stage_alert",
  };
  // Em 'all' o dono vê a organização inteira: o texto dele é o mesmo da gestão.
  const daCarteira: PushPayload = visibilidade === "all" ? ampla : { ...ampla, body: fixo };
  return { payload: ampla, etapa: { leadId: item.ref_id, daCarteira, semValor } };
}
