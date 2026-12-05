
import {
  resolveAssignmentDestination,
  type DestinationCandidate,
  type DestinationContact,
  type DestinationConversation,
  type Discard as DescarteDaCadeia,
  type DestinationLink,
  type DestinationDeal,
} from "@/lib/automation/destino-do-atribuir";


export const DESTINATION_MODES = ["fixo", "responsavel"] as const;
export type NoticeDestinationMode = (typeof DESTINATION_MODES)[number];


export const NOTICE_CHAIN: readonly DestinationCandidate[] = [
  "responsavel_da_conversa",
  "responsavel_do_negocio",
  "dono_da_carteira",
];


export type NoticeChainLink = DestinationCandidate | "numero_da_empresa";


export type NoticeDiscardReason = "ausente" | "id_invalido" | "sem_telefone" | "recusado";

export type NoticeDiscard = { elo: NoticeChainLink; motivo: NoticeDiscardReason };

export type NoticeDestination = {

  telefone: string | null;

  origem: NoticeChainLink | "sem_destino";

  user_id: string | null;

  descartes: NoticeDiscard[];
};


export type NoticeDestinationConfig = Record<string, unknown> | null | undefined;


export function noticeDestinationMode(config: NoticeDestinationConfig): NoticeDestinationMode {
  if (!config || typeof config !== "object") return "fixo";
  return config.destino_modo === "responsavel" ? "responsavel" : "fixo";
}


function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}


export function noticeChainIds(input: {
  conversa?: DestinationConversation;
  negocio?: DestinationDeal;
  contato?: DestinationContact;
}): string[] {
  const ids: string[] = [];
  const fromConversation = input.conversa as { assigned_to_user_id?: unknown; assignee_kind?: unknown } | null | undefined;
  const ofDeal = input.negocio as { owner_user_id?: unknown; owner_kind?: unknown } | null | undefined;
  const ofContact = input.contato as { carteira_user_id?: unknown } | null | undefined;
  if (fromConversation?.assignee_kind !== "agent") {
    const id = text(fromConversation?.assigned_to_user_id);
    if (id) ids.push(id);
  }
  if (ofDeal?.owner_kind !== "agent") {
    const id = text(ofDeal?.owner_user_id);
    if (id) ids.push(id);
  }
  const fromPortfolio = text(ofContact?.carteira_user_id);
  if (fromPortfolio) ids.push(fromPortfolio);
  return [...new Set(ids)];
}


function withoutPhone(ids: readonly string[], whatsapps: MemberWhatsAppNumbers): Set<string> {
  return new Set(ids.filter((id) => text(whatsapps.get(id)) === null));
}


export type MemberWhatsAppNumbers = ReadonlyMap<string, string | null | undefined>;


function linkOfNotice(link: DestinationLink): NoticeChainLink | null {
  return link === "responsavel_da_conversa" || link === "responsavel_do_negocio" || link === "dono_da_carteira"
    ? link
    : null;
}


function discardsOfNotice(
  discards: readonly DescarteDaCadeia[],
  vetoedByPhone: Set<string>,
  idsByLink: Map<NoticeChainLink, string>,
): NoticeDiscard[] {
  const output: NoticeDiscard[] = [];
  for (const d of discards) {
    const linkLocal = linkOfNotice(d.elo);
    if (!linkLocal) continue;
    const reason: NoticeDiscardReason =
      d.motivo === "recusado" && vetoedByPhone.has(idsByLink.get(linkLocal) ?? "")
        ? "sem_telefone"
        : d.motivo;
    output.push({ elo: linkLocal, motivo: reason });
  }
  return output;
}


export function resolveNoticeDestination(inputLocal: {
  config: NoticeDestinationConfig;
  conversa?: DestinationConversation;
  negocio?: DestinationDeal;
  contato?: DestinationContact;
  whatsapps: MemberWhatsAppNumbers;
}): NoticeDestination {
  const fromConfig = (inputLocal.config ?? null) as Record<string, unknown> | null;
  const numberFromCompany = text(fromConfig?.telefone_destino);



  if (noticeDestinationMode(fromConfig) === "fixo") {
    return numberFromCompany
      ? { telefone: numberFromCompany, origem: "numero_da_empresa", user_id: null, descartes: [] }
      : { telefone: null, origem: "sem_destino", user_id: null, descartes: [] };
  }

  const ids = noticeChainIds(inputLocal);
  const vetoed = withoutPhone(ids, inputLocal.whatsapps);
  const idsByLinkLocal = new Map<NoticeChainLink, string>();
  const fromConversationLocal = inputLocal.conversa as { assigned_to_user_id?: unknown; assignee_kind?: unknown } | null | undefined;
  const ofDealLocal = inputLocal.negocio as { owner_user_id?: unknown; owner_kind?: unknown } | null | undefined;
  const ofContactLocal = inputLocal.contato as { carteira_user_id?: unknown } | null | undefined;
  if (fromConversationLocal?.assignee_kind !== "agent" && text(fromConversationLocal?.assigned_to_user_id)) {
    idsByLinkLocal.set("responsavel_da_conversa", text(fromConversationLocal?.assigned_to_user_id)!);
  }
  if (ofDealLocal?.owner_kind !== "agent" && text(ofDealLocal?.owner_user_id)) {
    idsByLinkLocal.set("responsavel_do_negocio", text(ofDealLocal?.owner_user_id)!);
  }
  if (text(ofContactLocal?.carteira_user_id)) {
    idsByLinkLocal.set("dono_da_carteira", text(ofContactLocal?.carteira_user_id)!);
  }



  const chain = resolveAssignmentDestination(
    inputLocal.negocio,
    inputLocal.contato,
    { modo: "destino", destinos: NOTICE_CHAIN },
    [...vetoed],
    inputLocal.conversa,
  );

  const discardsLocal = discardsOfNotice(chain.descartes, vetoed, idsByLinkLocal);

  if (chain.user_id) {
    return {
      telefone: text(inputLocal.whatsapps.get(chain.user_id)) ?? null,
      origem: chain.motivo as NoticeChainLink,
      user_id: chain.user_id,
      descartes: discardsLocal,
    };
  }


  return numberFromCompany
    ? { telefone: numberFromCompany, origem: "numero_da_empresa", user_id: null, descartes: discardsLocal }
    : { telefone: null, origem: "sem_destino", user_id: null, descartes: discardsLocal };
}
