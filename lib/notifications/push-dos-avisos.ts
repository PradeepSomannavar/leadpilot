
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

type Notice = {
  id: string;
  kind: string;
  ref_kind: string | null;
  ref_id: string | null;
  title: string;
  body: string | null;
  para_user_id: string | null;
};


export type PushDoAviso = {
  payload: PushPayload;
  para: DestinoDoPush;

  seNinguemRecebeu?: DestinoDoPush;
  etapa?: { leadId: string; daCarteira: PushPayload; semValor: PushPayload };
};

type Assembly = { payload: PushPayload; etapa?: PushDoAviso["etapa"] };

function destinationOfHandoff(item: Notice): string {
  if (!item.ref_id) return CENTRAL;
  if (item.ref_kind === "conversation") return REFERENCIAS_DE_AVISO.conversation.href(item.ref_id);
  if (item.ref_kind === "contact") return REFERENCIAS_DE_AVISO.contact.href(item.ref_id);


  if (item.ref_kind === "proposal") return REFERENCIAS_DE_AVISO.proposal.href(item.ref_id);
  return CENTRAL;
}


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


  if (error) throw new Error(`Couldn't read the Hub notification: ${error.message}`);
  const item = data as Notice | null;
  if (!item) return null;
  const assembly = await buildPush(admin, orgId, item);
  if (!assembly) return null;


  if (item.para_user_id) {
    return {
      payload: assembly.etapa?.semValor ?? assembly.payload,
      para: { papelMinimo: PAPEL_MINIMO_DA_CENTRAL, soUsuario: item.para_user_id },
    };
  }
  const ofTime: DestinoDoPush = { papelMinimo: PAPEL_MINIMO_DA_CENTRAL };
  const assignees = await assigneesOfHandoff(admin, orgId, item);
  if (assignees.length > 0) {
    return {
      ...assembly,
      para: { papelMinimo: PAPEL_MINIMO_DA_CENTRAL, soUsuarios: assignees },
      seNinguemRecebeu: ofTime,
    };
  }
  return { ...assembly, para: ofTime };
}

/** Quem responde pela conversa da passagem. Vazio = o aviso é do time: */
async function assigneesOfHandoff(admin: SupabaseClient, orgId: string, item: Notice): Promise<string[]> {
  if (item.kind !== "handoff" || item.ref_kind !== "conversation" || !item.ref_id) return [];
  // ⚠️ Organização junto do id: o client é service-role e ignora RLS.
  const { data, error } = await admin
    .from("conversations")
    .select("assigned_to_user_id, contact_id, is_group")
    .eq("organization_id", orgId)
    .eq("id", item.ref_id)
    .maybeSingle();
  if (error) throw new Error(`Couldn't read the notification's conversation: ${error.message}`);
  const conversation = data as {
    assigned_to_user_id: string | null;
    contact_id: string | null;
    is_group: boolean | null;
  } | null;
  if (!conversation || conversation.is_group) return [];
  if (conversation.assigned_to_user_id || !conversation.contact_id) {
    return responsaveisDaConversa({ atribuidoA: conversation.assigned_to_user_id, donosDeNegocioAberto: [] });
  }
  const { data: deals, error: errorOfDeals } = await admin
    .from("crm_leads")
    .select("owner_user_id")
    .eq("organization_id", orgId)
    .eq("contact_id", conversation.contact_id)
    .eq("status", "open");
  if (errorOfDeals) throw new Error(`Couldn't read the notification's deals: ${errorOfDeals.message}`);
  return responsaveisDaConversa({
    atribuidoA: null,
    donosDeNegocioAberto: ((deals ?? []) as Array<{ owner_user_id: string | null }>).map((n) => n.owner_user_id),
  });
}

async function buildPush(admin: SupabaseClient, orgId: string, item: Notice): Promise<Assembly | null> {
  const sound = somDoAviso(item);
  if (sound === null) return null;
  const { idioma: language, fuso: timezone, visibilidade: visibility } = await organizacaoDoPush(admin, orgId);
  const tag = `aviso:${item.id}`;

  // Sem saldo no provedor: o título já nasceu no idioma da organização

  if (item.kind === "other" && item.ref_kind === "ai_provider_credential") {
    const body = traduzir("Top up the balance in the provider's account: replies will go out on their own once it's back.", language);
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



  if (item.kind === "proposta_pronta_para_revisao") {
    const body = traduzir("The AI prepared a proposal. Check it before sending.", language);
    return {
      payload: {
        title: truncar(item.title),
        body,
        corpoSemPrevia: body,
        tag,
        href: destinationOfHandoff(item),
      },
    };
  }

  if (sound === "pessoa") {
    const body = traduzir("Open the conversation to reply to the client.", language);
    return {
      payload: {
        title: traduzir("The AI handed a conversation to the team", language),
        body,
        corpoSemPrevia: body,
        tag,
        href: destinationOfHandoff(item),
        tipo: "handoff",
      },
    };
  }

  // Etapa que avisa: título e corpo já nasceram no idioma da organização, só

  let href = CENTRAL;
  let value: ReturnType<typeof valorDoNegocio> = null;
  if (item.ref_kind === "lead" && item.ref_id) {
    const { data: lead } = await admin
      .from("crm_leads")
      .select("pipeline_id, value_cents, currency")
      .eq("organization_id", orgId)
      .eq("id", item.ref_id)
      .maybeSingle();
    const row = lead as { pipeline_id?: string | null; value_cents?: number | null; currency?: string | null } | null;
    if (row?.pipeline_id) href = REFERENCIAS_DE_AVISO.lead.href(item.ref_id, row.pipeline_id);
    value = valorDoNegocio(row);
  }
  const fixed = truncar(item.body ?? "");
  const withoutValue: PushPayload = { title: truncar(item.title), body: fixed, corpoSemPrevia: fixed, tag, href, tipo: "stage_alert" };


  if (item.ref_kind !== "lead" || !item.ref_id) return { payload: withoutValue };
  const currency = value?.moeda ?? null;
  const today = await entradasDeHoje(admin, orgId, item.title, currency, inicioDoDia(new Date(), timezone));
  const day = linhaDoDia(traduzir("Today in this stage: {quantidade}", language), today, currency);
  const broad: PushPayload = {
    title: truncar(tituloComValor(item.title, value)),
    body: day ? truncar(day) : fixed,
    corpoSemPrevia: fixed,
    tag,
    href,
    tipo: "stage_alert",
  };
  // Em 'all' o dono vê a organização inteira: o texto dele é o mesmo da gestão.
  const ofPortfolio: PushPayload = visibility === "all" ? broad : { ...broad, body: fixed };
  return { payload: broad, etapa: { leadId: item.ref_id, daCarteira: ofPortfolio, semValor: withoutValue } };
}
