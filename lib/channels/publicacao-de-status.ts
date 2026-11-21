/** lib/channels/publicacao-de-status.ts — o Status do WhatsApp PELO adapter (#3397). */
import { createHash } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { comIdempotencia } from "@/lib/api/idempotency";
import { ehContatoPessoal, type MarcaDePessoal } from "@/lib/contacts/contato-pessoal";
import { lotesDeIds } from "@/lib/kanban/selecao";

import { lerGuardarHistorico } from "./acervo-do-historico";
import { capabilitiesOf } from "./capabilities";
import { canalDesativado } from "./desativado";
import { getAdapter } from "./index";
import { phoneLookupVariants } from "./phone-variants";
import {
  CHANNEL_SESSION_REF_COLUMNS,
  resolveSessionRef,
  type ChannelSessionRef,
} from "./session-ref";
import type { ChannelProvider, PublicoDoStatus } from "./types";

/**
 * O `endpoint` da chave de idempotência. É o MESMO nome da ferramenta MCP de
 * propósito:
 */
export const ENDPOINT_DA_PUBLICACAO_DE_STATUS = "mcp:crm_publish_whatsapp_status";

/** Limite de legenda do Status, medido no app (não é o do envio de mensagem). */
export const LEGENDA_MAXIMA = 1000;

/**
 * O código gravado no recibo da publicação sem resposta do canal. Recibo, e não
 * erro:
 */
const STATUS_INCERTO = 504;

/** Um telefone em dígitos: 8 a 15 (E.164 é até 15; 8 cobre fixo local com DDI). */
const Telefone = z.string().regex(/^\d{8,15}$/);

/** Tira tudo que não é dígito — a máscara é de quem digita, não do canal. */
export function digitosDoTelefone(valor: string): string {
  return valor.replace(/\D/g, "");
}

/**
 * Valida a lista de público DEPOIS de normalizar. Devolve os dígitos na ordem
 * recebida e sem repetição (mandar o mesmo número duas vezes é ruído, não …
 */
export function lerPublico(contatos: readonly string[] | undefined): PublicoDoStatus {
  if (!contatos || contatos.length === 0) {
    throw new Error(
      "publico_ausente: provide the contact list or `todos: true`. A Status never goes out to everyone by default.",
    );
  }
  const numeros: string[] = [];
  for (const [posicao, bruto] of contatos.entries()) {
    const lido = Telefone.safeParse(digitosDoTelefone(bruto));
    if (!lido.success) {
      throw new Error(
        `contato_invalido: entry ${posicao + 1} in the list isn't a phone number in digits (8 to 15, with country code).`,
      );
    }
    if (!numeros.includes(lido.data)) numeros.push(lido.data);
  }
  return { tipo: "contatos", numeros };
}

/** O que da ficha decide se ela sai do público. */
type FichaDoPublico = MarcaDePessoal & {
  is_blocked?: boolean | null;
  is_anonymized?: boolean | null;
};

function fichaForaDoPublico(ficha: FichaDoPublico | null): boolean {
  return Boolean(ficha?.is_blocked || ficha?.is_anonymized || ehContatoPessoal(ficha));
}

/**
 * Pergunta à marca de apagamento, com a régua da importação do histórico. Quem
 * chama lança `opt_out_ilegivel` em vez de ler a dúvida como "não foi apagado".
 */
async function foiApagadoAPedido(
  db: SupabaseClient,
  organizationId: string,
  numero: string,
): Promise<boolean> {
  const { data, error } = await db.rpc("fn_titular_apagado_a_pedido", {
    p_org: organizationId,
    p_telefone: numero,
    p_lid: null,
  });
  if (error) throw new Error(`opt_out_ilegivel: ${error.message}`);
  if (typeof data !== "boolean") throw new Error("opt_out_ilegivel: response without a boolean");
  return data;
}

/**
 * Tira da lista quem não pode ser alcançado, pelas duas grafias do número (nono
 * dígito) e também pelos telefones extras da ficha:
 */
async function semQuemSaiu(
  db: SupabaseClient,
  organizationId: string,
  numeros: readonly string[],
): Promise<string[]> {
  const fora = new Set<string>();
  for (const lote of lotesDeIds(numeros)) {
    const grafias = lote.flatMap((numero) => phoneLookupVariants(numero));
    const [principais, extras, apagados] = await Promise.all([
      db
        .from("contacts")
        .select("phone_number, is_blocked, is_anonymized, is_personal")
        .eq("organization_id", organizationId)
        .in("phone_number", grafias),
      db
        .from("contact_phones")
        .select("phone_number, contacts:contact_id(is_blocked, is_anonymized, is_personal)")
        .eq("organization_id", organizationId)
        .in("phone_number", grafias),
      // ponytail: uma pergunta por número (no máximo 500 na ferramenta); uma versão em lote da função quando a lista crescer.
      Promise.all(lote.map((numero) => foiApagadoAPedido(db, organizationId, numero))),
    ]);
    const erro = principais.error ?? extras.error;
    if (erro) throw new Error(`opt_out_ilegivel: ${erro.message}`);
    const linhas = (principais.data ?? []) as Array<FichaDoPublico & { phone_number: string }>;
    for (const linha of linhas) {
      if (fichaForaDoPublico(linha)) fora.add(linha.phone_number);
    }
    const linhasExtras = (extras.data ?? []) as unknown as Array<{
      phone_number: string;
      contacts: FichaDoPublico | null;
    }>;
    for (const { phone_number, contacts } of linhasExtras) {
      if (fichaForaDoPublico(contacts)) fora.add(phone_number);
    }
    lote.forEach((numero, posicao) => {
      if (apagados[posicao]) phoneLookupVariants(numero).forEach((grafia) => fora.add(grafia));
    });
  }
  return numeros.filter((numero) => !phoneLookupVariants(numero).some((grafia) => fora.has(grafia)));
}

export interface PublicacaoDeStatusInput {
  db: SupabaseClient;
  organizationId: string;
  /** `channel_sessions.id` do número que publica. */
  canalId: string;
  imagem: { mime: "image/jpeg" | "image/png"; base64: string };
  legenda?: string;
  /** Telefones como vieram; a normalização acontece aqui. */
  contatos?: readonly string[];
  /** `true` = todos os contatos do número. Exige consciência: não é o default. */
  todos?: boolean;
  /** Chave de deduplicação (24h). Sem ela, cada chamada publica. */
  idempotencyKey?: string;
  /**
   * O freio de quem chama, por DENTRO do efeito: depois das validações, e fora
   * do alcance do replay.
   */
  freio?: { segurar(): Promise<void>; registrar(): Promise<void> };
}

export interface PublicacaoDeStatusFeita {
  /** `false` só no recibo incerto, que nunca sai de `publicarStatusDoWhatsapp`. */
  publicado: boolean;
  /** Id que o canal deu à publicação; `null` quando ele não devolve id. */
  statusId: string | null;
  /** `"todos"` ou `"N contato(s)"` — quem a publicação alcançou, dito de volta. */
  publico: string;
  /** Quantos saíram da lista: opt-out, anonimização ou contato pessoal. */
  excluidos: number;
  /** `true` quando a resposta veio do recibo da primeira publicação. */
  deduplicado: boolean;
}

/** Publica a imagem no Status do número escolhido. */
export async function publicarStatusDoWhatsapp(
  input: PublicacaoDeStatusInput,
): Promise<PublicacaoDeStatusFeita> {
  // Validar primeiro é o que impede a chamada de gastar uma ida ao banco (e uma
  // reserva de idempotência) para recusar por entrada inválida.
  if (input.todos && input.contatos && input.contatos.length > 0) {
    throw new Error("publico_ambiguo: use the contact list OR `todos: true`, not both.");
  }
  const publico: PublicoDoStatus = input.todos ? { tipo: "todos" } : lerPublico(input.contatos);

  // ── A sessão ───────────────────────────────────────────────────────────────
  const { data, error } = await input.db
    .from("channel_sessions")
    .select(`id, status, archived_at, metadata, ${CHANNEL_SESSION_REF_COLUMNS}`)
    .eq("organization_id", input.organizationId)
    .eq("id", input.canalId)
    .maybeSingle();
  if (error) throw new Error(`canal_ilegivel: ${error.message}`);
  const sessao = data as
    | (ChannelSessionRef & { status: string | null; archived_at: string | null; metadata: unknown })
    | null;
  if (!sessao) throw new Error("canal_nao_encontrado");
  if (sessao.archived_at) throw new Error("canal_arquivado");
  if (canalDesativado(sessao.metadata)) {
    throw new Error(
      "canal_desativado: this channel is turned off. Turn it back on in the Connections Hub to post.",
    );
  }

  // ── A pergunta é ao CANAL, não ao nome dele ────────────────────────────────
  const provider = sessao.provider as ChannelProvider;
  if (!capabilitiesOf(provider).statusUpdates) {
    // "sem erro": a capability respondeu, e a resposta é que esta operação não
    // existe neste canal. A frase abaixo é a explicação para quem tentou.
    throw new Error(
      "canal_sem_status: this channel doesn't post WhatsApp Status. Status belongs to the app, and only a number connected by QR code posts it.",
    );
  }
  const adapter = getAdapter(provider);
  const publicarStatus = adapter.publishStatus;
  if (!publicarStatus) {
    // Divergência entre a matriz e o adapter é defeito NOSSO, e falhar aqui é o
    // que faz aparecer no CI em vez de virar um botão que promete e não faz.
    throw new Error(`canal_sem_publicacao: ${provider} declares statusUpdates but doesn't implement publishStatus`);
  }

  if (sessao.status !== "WORKING") {
    throw new Error(
      `canal_desconectado: this number's WhatsApp isn't connected (state: ${sessao.status ?? "desconhecido"}). Reconnect it by QR code.`,
    );
  }

  if (publico.tipo === "todos" && !lerGuardarHistorico(sessao.metadata)) {
    // O acervo NÃO é ligado aqui (#999). A ferramenta explica o que falta, e o
    // operador decide:
    throw new Error(
      "acervo_desligado: posting to all contacts depends on this number keeping WhatsApp history, and that option is turned off on this connection. Turn on \"Keep history\" in the Connections Hub, or provide the contact list.",
    );
  }

  const sessionRef = resolveSessionRef(sessao);
  const legenda = input.legenda?.trim() ? input.legenda.trim() : undefined;
  if (legenda && legenda.length > LEGENDA_MAXIMA) {
    throw new Error(`legenda_longa: the caption is over ${LEGENDA_MAXIMA} characters.`);
  }

  // ── O efeito ───────────────────────────────────────────────────────────────
  const publicar = async (): Promise<{ resposta: PublicacaoDeStatusFeita; status: number }> => {
    // Aqui, e não antes da chave: o replay devolve o recibo sem reler, e quem saiu
    // da lista depois da publicação não vira conflito de chave.
    const destino: PublicoDoStatus =
      publico.tipo === "todos"
        ? publico
        : {
            tipo: "contatos",
            numeros: await semQuemSaiu(input.db, input.organizationId, publico.numeros),
          };
    if (destino.tipo === "contatos" && destino.numeros.length === 0) {
      throw new Error(
        "publico_vazio: all contacts in the list asked not to be disturbed, were anonymized or are personal contacts. Nothing was posted.",
      );
    }
    await input.freio?.segurar();
    const { externalId, incerto } = await publicarStatus({
      organizationId: input.organizationId,
      sessionRef,
      imagem: input.imagem,
      legenda,
      publico: destino,
    });
    await input.freio?.registrar();
    return {
      resposta: {
        publicado: !incerto,
        statusId: externalId,
        publico: destino.tipo === "todos" ? "todos" : `${destino.numeros.length} contato(s)`,
        excluidos:
          publico.tipo === "contatos" && destino.tipo === "contatos"
            ? publico.numeros.length - destino.numeros.length
            : 0,
        deduplicado: false,
      },
      status: incerto ? STATUS_INCERTO : 200,
    };
  };

  const concluir = (
    efeito: { resposta: PublicacaoDeStatusFeita; status: number },
    deduplicado: boolean,
  ): PublicacaoDeStatusFeita => {
    if (efeito.status === STATUS_INCERTO) {
      throw new Error(
        "publicacao_incerta: WhatsApp didn't respond, and the image may have gone out. Check the Status on the number's phone before repeating. If it didn't go out, post with a new key.",
      );
    }
    return { ...efeito.resposta, deduplicado };
  };

  if (!input.idempotencyKey) {
    return concluir(await publicar(), false);
  }

  // O hash cobre o que IDENTIFICA a publicação: o número, o público, a legenda e
  // os BYTES da imagem (por hash, não o base64 inteiro, que não caberia numa …
  const corpo = {
    canal: input.canalId,
    publico,
    legenda: legenda ?? null,
    imagem: createHash("sha256").update(input.imagem.base64).digest("hex"),
  };
  const desfecho = await comIdempotencia<PublicacaoDeStatusFeita>({
    db: input.db,
    organizationId: input.organizationId,
    endpoint: ENDPOINT_DA_PUBLICACAO_DE_STATUS,
    chave: input.idempotencyKey,
    corpo,
    executar: publicar,
  });

  switch (desfecho.tipo) {
    case "executou":
      return concluir(desfecho, false);
    case "replay":
      // A primeira publicação vale como resposta: NÃO publica de novo.
      return concluir(desfecho, true);
    case "conflito":
      throw new Error(
        "idempotency_conflict: this key was already used for another post (different number, audience, caption or image). Use a new key.",
      );
    case "em_curso":
      throw new Error(
        "idempotency_in_progress: a post with this key is in progress. Try again in a moment.",
      );
  }
}
