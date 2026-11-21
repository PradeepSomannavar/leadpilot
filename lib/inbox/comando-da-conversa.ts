/** Quem manda nesta conversa — a pergunta com UMA resposta. */

import { formatDistanceStrict } from "date-fns";
import type { Locale } from "date-fns";

/** As colunas de que esta função precisa — nada além. */
export interface FatosDoComando {
  status: string;
  /** A ORG tem atendimento automático de pé? */
  automaticoDaOrg?: boolean;
  assigned_to_user_id: string | null;
  /** Nome do atendente, quando o servidor conseguiu resolvê-lo (pode ser null). */
  assigned_to_user_name?: string | null;
  assignee_kind?: string | null;
  /** ISO, ou o literal `"infinity"` que o Postgres devolve para o silêncio durável. */
  bot_silenced_until?: string | null;
  /**
   * `conversations.last_handoff_reason` — distingue um handoff formal de uma
   * PAUSA por resposta no celular (`MOTIVO_ATENDIMENTO_MANUAL`), que tem um …
   */
  last_handoff_reason?: string | null;
  /** A trava do CONTATO — irrevogável pelo agente. */
  force_human?: boolean | null;
  /**
   * Conversa de GRUPO de WhatsApp (`conversations.is_group`). O automático nunca
   * atende grupo (o banco nem emite `message.received` para ele), então grupo sem …
   */
  is_group?: boolean | null;
  /** O contato pediu para não receber mensagens (`contacts.is_blocked`). */
  is_blocked?: boolean | null;
  /**
   * HÁ AGENTE QUE VAI RESPONDER ESTA CONVERSA? — o fato por NÚMERO que o banco
   * passou a responder na migration 9331 (`automatico_da_conversa(c)`).
   */
  automaticoDaConversa?: boolean;
}

export type Comando =
  /** Uma pessoa está no comando. */
  | { quem: "humano"; userId: string; nome: string | null }
  /** O automático está atendendo. */
  | { quem: "automatico" }
  /**
   * Sem dono e sem trava, mas a org NÃO tem atendimento automático de pé — então
   * não há quem responda. É o estado de toda instalação que ainda não configurou
   * agente, e a versão anterior desta função o chamava de "automatico": a tela
   * afirmava que o robô estava cuidando de conversas que ninguém estava
   * respondendo — na primeira impressão, que é P0.
   */
  | { quem: "ninguem" }
  /** Ninguém: o automático saiu e nenhuma pessoa assumiu. É a fila. */
  | { quem: "aguardando" }
  /** Acabou. Nem pessoa nem automático têm o que fazer aqui. */
  | { quem: "encerrada" };

/** Motivo gravado por `pausarIaPorAtendimentoManual` (espelha `atendimento-manual.ts`). */
const MOTIVO_ATENDIMENTO_MANUAL = "Manual support through the channel (reply outside the CRM)";

export type MotivoDoSilencio =
  /** Alguém assumiu. Ação: só devolver ao automático libera. */
  | "atendente_no_comando"
  /** `contacts.force_human` — vale para TODAS as conversas deste cliente. */
  | "contato_travado"
  /** Alguém pausou de propósito, ou o automático passou o caso para uma pessoa. */
  | "pausado"
  /**
   * Uma pessoa respondeu o cliente pelo CELULAR (fora do CRM). A pausa é
   * durável: só o comando `#on` pelo celular ou "devolver ao automático" na tela
   * religam a IA. Ação: devolver quando o atendimento humano terminar.
   */
  | "atendimento_pelo_celular"
  /** Janela deslizante do envio manual. Ação: NENHUMA — volta sozinho. */
  | "resposta_humana_recente"
  /**
   * `contacts.is_blocked` — o cliente pediu para sair. Ação: NENHUMA no
   * automático; quem decide reabrir é o cliente, não a equipe.
   */
  | "contato_descadastrado";

export interface ComandoDaConversa {
  comando: Comando;
  /** O automático responderia a próxima mensagem do cliente? */
  automaticoAtivo: boolean;
  /**
   * Existe uma TRAVA vigente a devolver — silêncio na conversa ou `force_human`
   * no contato.
   */
  travaVigente: boolean;
  /** Por que ele está calado. `null` quando está ativo. */
  motivo: MotivoDoSilencio | null;
  /**
   * Quando o silêncio se desfaz sozinho — só existe para
   * `resposta_humana_recente`.
   */
  silencioAte: Date | null;
}

/** O literal que o PostgREST devolve para `timestamptz 'infinity'`. */
const INFINITO = "infinity";
/** O gêmeo do INFINITO, e ele NÃO é silêncio. */
const MENOS_INFINITO = "-infinity";

/**
 * `resolved` entra, e a razão de ele não estar aqui antes é uma pergunta
 * diferente:
 */
export const STATUS_ENCERRADOS_LISTA = ["closed", "archived", "resolved"] as const;
export const STATUS_ENCERRADOS: ReadonlySet<string> = new Set(STATUS_ENCERRADOS_LISTA);

/** O PRÉ-FILTRO DO COMANDO — o que o banco pode recusar ANTES de avaliar a função. */
export const COMANDOS_SEM_DONO_E_ABERTOS = ["aguardando", "automatico", "ninguem"] as const;

export interface PreFiltroDoComando {
  /** `.is("assigned_to_user_id", null)` — sem dono é condição da função. */
  semDono: true;
  /** `.not("status", "in", "(closed,archived,resolved)")` — idem. */
  statusEncerrados: readonly string[];
}

/** Os predicados do pré-filtro, ou `null` quando a consulta é a de sempre. */
export function preFiltroDoComando(
  comando: string | readonly string[] | null | undefined,
): PreFiltroDoComando | null {
  const pedidos = typeof comando === "string" ? [comando] : (comando ?? []);
  if (pedidos.length === 0) return null;
  const dentroDoConjunto = pedidos.every((c) =>
    (COMANDOS_SEM_DONO_E_ABERTOS as readonly string[]).includes(c),
  );
  if (!dentroDoConjunto) return null;
  return { semDono: true, statusEncerrados: STATUS_ENCERRADOS_LISTA };
}

/**
 * Aplica o pré-filtro NA MESMA consulta — a lista e as duas contagens chamam esta
 * função, e é ela que garante que o pedido seja um só em vez de três cópias.
 */
export interface ConsultaComPreFiltro<Q> {
  is(coluna: string, valor: null): Q;
  not(coluna: string, operador: "in", valor: string): Q;
}

export function comPreFiltroDoComando<Q extends ConsultaComPreFiltro<Q>>(
  consulta: Q,
  comando: string | readonly string[] | null | undefined,
): Q {
  const pre = preFiltroDoComando(comando);
  // Sem pré-filtro a consulta volta INTACTA — nenhum predicado a mais, nenhuma
  // mudança de plano, nenhuma mudança de resposta.
  if (!pre) return consulta;
  return consulta
    .is("assigned_to_user_id", null)
    .not("status", "in", `(${pre.statusEncerrados.join(",")})`);
}

/** O silêncio, lido do jeito que o Postgres o entrega. */
export function silencioVigente(
  valor: string | null | undefined,
  agora: Date,
): { vigente: boolean; duravel: boolean; ate: Date | null } {
  if (valor === null || valor === undefined) return { vigente: false, duravel: false, ate: null };
  if (valor === MENOS_INFINITO) return { vigente: false, duravel: false, ate: null };
  const ate = new Date(valor);
  if (valor === INFINITO || Number.isNaN(ate.getTime())) {
    return { vigente: true, duravel: true, ate: null };
  }
  return { vigente: ate.getTime() > agora.getTime(), duravel: false, ate };
}

export function comandoDaConversa(fatos: FatosDoComando, agora: Date = new Date()): ComandoDaConversa {
  const silencio = silencioVigente(fatos.bot_silenced_until, agora);
  const travado = fatos.force_human === true;
  const bloqueado = fatos.is_blocked === true;
  const encerrada = STATUS_ENCERRADOS.has(fatos.status);
  const grupo = fatos.is_group === true;

  const comando: Comando = fatos.assigned_to_user_id
    ? {
        quem: "humano",
        userId: fatos.assigned_to_user_id,
        nome: fatos.assigned_to_user_name ?? null,
      }
    : encerrada
      ? { quem: "encerrada" }
      : // Sem dono: quem manda depende do automático estar de pé. Calado e sem
      // dono é a conversa que o automático escalou e ninguém pegou — a fila. …
        grupo || silencio.vigente || travado || bloqueado
        ? { quem: "aguardando" }
        : // As duas perguntas da #4012, NA MESMA ORDEM do wrapper do banco
        // (`comando_da_conversa`, migration 9331):
          fatos.automaticoDaOrg === false
          ? { quem: "ninguem" }
          : // Há agente na organização, mas não publicado NESTE número (ou o
          // contato está fora da lista de teste do canal):
            fatos.automaticoDaConversa === false
            ? { quem: "aguardando" }
            : { quem: "automatico" };

  /** Encerrada COM dono continua nomeando quem atendeu. */
  const comandoFinal: Comando = comando;

  const automaticoAtivo =
    !grupo && !encerrada && !travado && !bloqueado && !silencio.vigente && fatos.automaticoDaConversa !== false;

  const motivo: MotivoDoSilencio | null = automaticoAtivo
    ? null
    : grupo
      ? null // Grupo não é automático pausado: o automático nunca o atende.
      : encerrada
      ? null // Encerrada não é silêncio: é ausência de assunto. O estado já diz.
      : fatos.automaticoDaConversa === false && !silencio.vigente
        ? // Sem agente NESTE número (ou fora da lista de teste) não há
        // automático PAUSADO a explicar: não há automático aqui.
          null
      : bloqueado
        ? // ANTES de `travado`, de propósito: quando as duas valem, é o opt-out que
        // decide a AÇÃO — não há nenhuma.
          "contato_descadastrado"
        : travado
          ? "contato_travado"
          : // Ordem importa: a trava do CONTATO é mais forte e mais ampla que a da
          // conversa, então ela nomeia o motivo mesmo havendo silêncio local …
            silencio.duravel
            ? fatos.assigned_to_user_id
              ? "atendente_no_comando"
              : fatos.last_handoff_reason === MOTIVO_ATENDIMENTO_MANUAL
                ? "atendimento_pelo_celular"
                : "pausado"
            : "resposta_humana_recente";

  return {
    comando: comandoFinal,
    automaticoAtivo,
    // `bloqueado` ANULA a trava devolvível: veja o comentário de `is_blocked` em
    // `FatosDoComando`.
    travaVigente: (travado || silencio.vigente) && !bloqueado && !grupo,
    motivo,
    silencioAte: motivo === "resposta_humana_recente" ? silencio.ate : null,
  };
}

/**
 * O que a tela ESCREVE para cada estado. Fica aqui, ao lado da regra, porque foi
 * ter duas listas em arquivos diferentes que fez a timeline e o banco divergirem …
 */
export const ROTULO_DO_COMANDO: Record<Comando["quem"], string> = {
  humano: "In progress",
  automatico: "Automatic responding",
  ninguem: "No agent",
  aguardando: "Waiting for agent",
  encerrada: "Closed",
};

export const ROTULO_DO_MOTIVO: Record<MotivoDoSilencio, string> = {
  atendimento_pelo_celular: "Automatic paused — handled from the phone (#on turns it back on)",
  atendente_no_comando: "Automatic paused — someone took over",
  contato_travado: "Automatic paused for this client",
  pausado: "Automatic paused",
  resposta_humana_recente: "Automatic resumes shortly",
  contato_descadastrado: "Client asked not to receive messages",
};

/** O VOCABULÁRIO QUE O BANCO FALA — cinco, desde a issue #4012. */
export const COMANDOS_DO_BANCO = [
  "humano",
  "automatico",
  "aguardando",
  "encerrada",
  "ninguem",
] as const;
export type ComandoDoBanco = (typeof COMANDOS_DO_BANCO)[number];

/** O QUE A ABA "FILA" PEDE, e é aqui que o fato org-wide entra. */
export function comandosDaFila(automaticoDaOrg?: boolean): ComandoDoBanco[] {
  // `ninguem` está SEMPRE: desde a #4012 o banco é quem diz que a conversa sem dono
  // não tem robô por trás (a organização não tem agente no ar), e essa conversa …
  return automaticoDaOrg === false
    ? ["aguardando", "ninguem", "automatico"]
    : ["aguardando", "ninguem"];
}

/** A ORDEM DA FILA, num lugar só — mais tempo esperando primeiro. */
/** "Este pedido é o da Fila?" — a mesma pergunta na rota e na lista. */
export function ehAFila(f: {
  comando?: readonly string[] | null;
  assigned_to?: string | null;
}): boolean {
  return f.comando?.includes("aguardando") ?? f.assigned_to === "unassigned";
}

export const ORDEM_DA_ESPERA = {
  coluna: "awaiting_since",
  opcoes: { ascending: true, nullsFirst: false },
} as const;

/**
 * O INSTANTE que a Fila trata como espera, para quem já tem a linha na mão — a
 * contraparte de `ORDEM_DA_ESPERA`, que é a COLUNA pedida ao banco.
 */
export function esperaDaConversa(c: {
  awaiting_since?: string | null;
  last_inbound_at?: string | null;
  created_at?: string | null;
}): string | null {
  return c.awaiting_since ?? c.last_inbound_at ?? c.created_at ?? null;
}

/** O TEXTO da pílula ("Aguardando há 5 min"), a partir do MESMO instante. */
export function rotuloDaEspera(
  desde: string | null,
  agora: Date,
  t: (texto: string) => string = (texto) => texto,
  locale?: Locale,
): string {
  if (!desde) return t("Waiting");
  return `${t("Waiting")} ${formatDistanceStrict(new Date(desde), agora, {
    addSuffix: true,
    ...(locale ? { locale } : {}),
  })}`;
}
