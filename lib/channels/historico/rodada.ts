/** Uma RODADA da importação do histórico do WhatsApp (#999). */
import type { SupabaseClient } from "@supabase/supabase-js";

import { canonicalPhoneBR } from "@/lib/channels/phone-variants";
import { resumirErroDaImportacao } from "@/lib/channels/historico/resumo-do-erro";
import { buscaEmLotes } from "@/lib/supabase/em-lotes";
import { getWahaClient } from "@/lib/waha/client";
import {
  bodyOf,
  ehReacao,
  notifyNameOf,
  parseChatId,
  resolveMessageType,
  type WahaPayload,
} from "@/lib/waha/ingest";
import { previaDaMensagem } from "@/lib/messaging/previa-da-mensagem";
import { MARGEM_PARA_CHAMADA_MS, TETO_DO_DOWNLOAD_MS } from "@/lib/channels/historico/prazo";
import {
  candidatosDeExternalId,
  identidadeDoChat,
  mapearMensagemDoAcervo,
  type LinhaDeMensagemImportada,
} from "@/lib/channels/historico/mapear";
import {
  fichaDoCrmParaOChat,
  telefonesDoChatParaFicha,
  type EscopoDaImportacao,
  type FichaDoCrm,
} from "@/lib/channels/historico/fichas-do-crm";
import {
  avisarClienteSemResposta,
  avisarResumoDaRecuperacao,
  fecharResumoDaRecuperacao,
} from "@/lib/channels/historico/avisos-da-queda";
import {
  aplicarEfeitosDaRecuperacao,
  type EntradaDaRecuperacao,
} from "@/lib/channels/pos-entrada";

export interface TetoDaRodada {
  conversas: number;
  mensagens: number;
  /** Chamadas ao canal por rodada (páginas de conversas + páginas de mensagens). */
  chamadas?: number;
}

/** 3 conversas OU 300 mensagens OU 20 chamadas ao canal por rodada, o que vier primeiro. */
export const TETO_PADRAO: Required<TetoDaRodada> = { conversas: 3, mensagens: 300, chamadas: 20 };

export interface CursorDaImportacao {
  indiceConversa: number;
  offsetMensagens: number;
  /** Epoch em segundos; fixado na primeira rodada. */
  desde?: number;
  /**
   * A conversa de `indiceConversa` já passou inteira pela trava de apagamento
   * a pedido: `offsetMensagens` é da passada de gravação.
   */
  conferida?: boolean;
  /** Escopo `so_crm`: a ficha que a conversa de `indiceConversa` já casou. */
  fichaContactId?: string | null;
  fichaChatId?: string | null;
  /**
   * Só da importação da queda (Spec 32 §2): por conversa que recebeu mensagem
   * recuperada, quem é o contato e de quem foi a última mensagem gravada.
   */
  tocadas?: Record<string, TocadaDaRecuperacao>;
}

export interface TocadaDaRecuperacao {
  contactId: string;
  /** Lado da mensagem mais nova recuperada nessa conversa. */
  ultima: "in" | "out";
  /** ISO da mensagem de `ultima` (a mais nova vence). */
  em: string;
}

/** O cursor de posição: o que a rodada firma e refaz. `tocadas` tem vida própria. */
type CursorDePosicao = Required<Omit<CursorDaImportacao, "tocadas">>;

/** Uma mensagem que esta rodada acabou de gravar (não as que já existiam). */
export interface MensagemGravadaDaRodada {
  linha: LinhaDeMensagemImportada;
  texto: string | null;
  /** A prévia que a conversa mostra na caixa (mesma regra do ao vivo). */
  previa: string;
  /** O nome que o canal deu ao remetente, só de mensagem recebida. */
  nome: string | null;
}

export interface OpcoesDaRodada {
  /**
   * Epoch em ms. A rodada não começa chamada ao canal sem `MARGEM_PARA_CHAMADA_MS`
   * pela frente: para com o cursor firme e a próxima segue. Sem ele, sem prazo.
   */
  prazo?: number;
  /** Relógio (epoch em ms); os testes passam um de mentira. */
  relogio?: () => number;
}

/** `aguardando`: a importação da queda espera o número voltar a ler (Spec 32 §2); a rodada não a roda. */
export type StatusDaImportacao = "previa" | "aguardando" | "rodando" | "concluida" | "erro" | "cancelada";

export interface ResultadoDaRodada {
  /**
   * `rodando`/`concluida`/`erro` vêm desta rodada. Outro valor (`cancelada`,
   * por exemplo) é o que a linha tinha quando a rodada foi gravar e encontrou …
   */
  status: StatusDaImportacao;
  gravadas: number;
  existentes: number;
}

/** Página de mensagens pedida ao canal; menor quando o teto está perto. */
const PAGINA_DE_MENSAGENS = 100;
/** Página de conversas: processada inteira em memória (grupo, status e conversa
 * antiga são pulados sem nova chamada). */
const PAGINA_DE_CONVERSAS = 50;
const SEGUNDOS_POR_DIA = 86_400;
/** Falhas de transporte do canal na mesma mídia antes de marcá-la indisponível. */
const LIMITE_DE_TENTATIVAS_DE_MIDIA = 3;
/**
 * Orçamento, em bytes codificados, dos `external_id` de UMA consulta de
 * deduplicação.
 */
const BYTES_DE_CANDIDATOS_POR_CONSULTA = 4096;

interface Importacao {
  id: string;
  organization_id: string;
  channel_session_id: string;
  status: string;
  /** `null` quando a janela é `desde`/`ate` (importação da queda). */
  dias: number | null;
  /** Ausentes nas linhas antigas (e nos dublês de teste): valem os padrões. */
  escopo?: EscopoDaImportacao | null;
  origem?: "manual" | "queda" | null;
  desde?: string | null;
  ate?: string | null;
  cursor: Partial<CursorDaImportacao> | null;
  conversas_feitas: number | null;
  mensagens_gravadas: number | null;
  mensagens_existentes: number | null;
  mensagens_ignoradas: number | null;
  midias_baixadas: number | null;
  midias_indisponiveis: number | null;
}

function mensagemDeErro(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (err && typeof err === "object" && typeof (err as { message?: unknown }).message === "string") {
    return (err as { message: string }).message;
  }
  return String(err);
}

export async function rodarUmaRodada(
  admin: SupabaseClient,
  importacaoId: string,
  teto: TetoDaRodada = TETO_PADRAO,
  opcoes: OpcoesDaRodada = {},
): Promise<ResultadoDaRodada> {
  const { data: lida, error: erroDeLeitura } = await admin
    .from("importacoes_de_historico")
    .select("*")
    .eq("id", importacaoId)
    .maybeSingle();
  if (erroDeLeitura) throw new Error(`importacao_leitura: ${mensagemDeErro(erroDeLeitura)}`);
  const imp = lida as Importacao | null;
  if (!imp) throw new Error("importacao_nao_encontrada");
  if (imp.status === "concluida") return { status: "concluida", gravadas: 0, existentes: 0 };
  if (imp.status !== "rodando") throw new Error("importacao_nao_esta_rodando");

  const cursorSalvo = imp.cursor ?? {};
  const escopo: EscopoDaImportacao = imp.escopo ?? "todos";
  const origemDaQueda = imp.origem === "queda";
  // Janela com fim (Spec 32 §1): `desde` manda sobre `dias`; `ate` é exclusivo e
  // filtra LOCAL, na rodada (o canal só filtra o início).
  const desdeDaLinha = imp.desde ? Math.floor(Date.parse(imp.desde) / 1000) : null;
  const ateSegundos = imp.ate ? Math.floor(Date.parse(imp.ate) / 1000) : null;
  const dentroDoFim = (p: WahaPayload) =>
    // Sem instante numérico não há como provar que está antes do fim: com `ate`
    // definido fica fora (o mapeador gravaria 1970 e ela viraria a "última" da conversa).
    ateSegundos === null || (typeof p.timestamp === "number" && p.timestamp < ateSegundos);
  const cursor: CursorDePosicao = {
    indiceConversa: cursorSalvo.indiceConversa ?? 0,
    offsetMensagens: cursorSalvo.offsetMensagens ?? 0,
    desde:
      cursorSalvo.desde ??
      desdeDaLinha ??
      Math.floor(Date.now() / 1000) - (imp.dias ?? 0) * SEGUNDOS_POR_DIA,
    conferida: cursorSalvo.conferida ?? false,
    fichaContactId: cursorSalvo.fichaContactId ?? null,
    fichaChatId: cursorSalvo.fichaChatId ?? null,
  };
  // Só da queda; mudar `tocadas` não mexe no cursor de posição (não é refeito).
  let tocadas: Record<string, TocadaDaRecuperacao> = origemDaQueda ? { ...(cursorSalvo.tocadas ?? {}) } : {};
  /** Manual grava o cursor como sempre; a queda leva também as conversas tocadas. */
  const cursorParaGravar = (): CursorDaImportacao => {
    // `fichaContactId` só vai ao banco quando há ficha decidida: o cursor da
    // importação manual (`todos`) fica exatamente como sempre foi.
    const { fichaContactId, fichaChatId, ...posicao } = cursor;
    const base: CursorDaImportacao =
      fichaContactId && fichaChatId ? { ...posicao, fichaContactId, fichaChatId } : posicao;
    return origemDaQueda ? { ...base, tocadas } : base;
  };
  const irParaConversa = (posicao: number) => {
    cursor.indiceConversa = posicao;
    cursor.offsetMensagens = 0;
    cursor.conferida = false;
    cursor.fichaContactId = null;
    cursor.fichaChatId = null;
  };
  const desta = { conversas: 0, gravadas: 0, existentes: 0, ignoradas: 0 };
  // Fora de `desta` de propósito: mídia resolvida não volta a `pendente` quando a
  // rodada recua o cursor, então o contador não pode recuar junto.
  const midias = { baixadas: 0, indisponiveis: 0 };

  /**
   * Grava SÓ se a importação ainda está `rodando`: um cancelamento feito
   * durante a rodada não vira `concluida`.
   */
  const salvar = async (extra: Record<string, unknown>): Promise<StatusDaImportacao | null> => {
    const { data, error } = await admin
      .from("importacoes_de_historico")
      .update({
        cursor: cursorParaGravar(),
        conversas_feitas: (imp.conversas_feitas ?? 0) + desta.conversas,
        mensagens_gravadas: (imp.mensagens_gravadas ?? 0) + desta.gravadas,
        mensagens_existentes: (imp.mensagens_existentes ?? 0) + desta.existentes,
        mensagens_ignoradas: (imp.mensagens_ignoradas ?? 0) + desta.ignoradas,
        midias_baixadas: (imp.midias_baixadas ?? 0) + midias.baixadas,
        midias_indisponiveis: (imp.midias_indisponiveis ?? 0) + midias.indisponiveis,
        updated_at: new Date().toISOString(),
        ...extra,
      } as never)
      .eq("id", importacaoId)
      .eq("status", "rodando")
      .select("id");
    if (error) throw new Error(`importacao_gravacao: ${mensagemDeErro(error)}`);
    if ((data ?? []).length > 0) return null;
    const { data: atual, error: erroDoAtual } = await admin
      .from("importacoes_de_historico")
      .select("*")
      .eq("id", importacaoId)
      .maybeSingle();
    if (erroDoAtual) throw new Error(`importacao_leitura: ${mensagemDeErro(erroDoAtual)}`);
    return (atual as { status?: StatusDaImportacao } | null)?.status ?? "cancelada";
  };

  /**
   * Por mensagem NOVA da queda (Spec 32 §3): a recebida chama só os efeitos de "o
   * cliente respondeu"; a enviada pelo aparelho não tem efeito.
   */
  const registrarRecuperadas = async (
    alvo: { contactId: string; conversationId: string },
    gravadas: MensagemGravadaDaRodada[],
  ) => {
    for (const g of gravadas) {
      const recebida = g.linha.direction === "inbound";
      if (recebida) {
        const entrada: EntradaDaRecuperacao = {
          organizationId: imp.organization_id,
          contactId: alvo.contactId,
          conversationId: alvo.conversationId,
          // Sem id de linha: a rodada não o devolve, e nenhum efeito desta trilha o usa.
          messageId: null,
          channelSessionId: imp.channel_session_id,
          texto: g.texto,
          nomeDoContato: g.nome,
          // Identifica a mensagem: é o id do evento em memória do follow-up (idempotência).
          requestId: `recuperacao:${imp.id}:${g.linha.external_id}`,
          origem: "historico_queda",
          enviadaEm: g.linha.sent_at,
          previa: g.previa,
        };
        await aplicarEfeitosDaRecuperacao(admin, entrada);
      }
      const atual = tocadas[alvo.conversationId];
      if (!atual || g.linha.sent_at >= atual.em) {
        tocadas = {
          ...tocadas,
          [alvo.conversationId]: {
            contactId: alvo.contactId,
            ultima: recebida ? "in" : "out",
            em: g.linha.sent_at,
          },
        };
      }
    }
  };

  /**
   * Fim da importação da queda (Spec 32 §2). Só roda quando ESTA rodada de fato
   * trocou o status (`salvar` devolveu `null`):
   */
  const avisarFimDaQueda = async (status: "concluida" | "erro", erro?: string) => {
    if (!origemDaQueda) return;
    const organizationId = imp.organization_id;
    const channelSessionId = imp.channel_session_id;
    if (status === "erro") {
      await avisarResumoDaRecuperacao(admin, {
        organizationId,
        channelSessionId,
        motivo: "erro",
        erro: resumirErroDaImportacao(erro ?? ""),
      });
      return;
    }
    for (const [conversationId, tocada] of Object.entries(tocadas)) {
      if (tocada.ultima !== "in") continue;
      // A importação termina minutos depois da volta: a equipe pode já ter
      // respondido AO VIVO.
      const { data: conversa, error: erroDaConversa } = await admin
        .from("conversations")
        .select("last_outbound_at")
        .eq("organization_id", organizationId)
        .eq("id", conversationId)
        .maybeSingle();
      if (erroDaConversa) continue;
      const ultimaSaida = (conversa as { last_outbound_at: string | null } | null)?.last_outbound_at ?? null;
      if (ultimaSaida && Date.parse(ultimaSaida) >= Date.parse(tocada.em)) continue;
      await avisarClienteSemResposta(admin, { organizationId, conversationId, contactId: tocada.contactId });
    }
    const mensagens = (imp.mensagens_gravadas ?? 0) + desta.gravadas;
    if (mensagens > 0) {
      await avisarResumoDaRecuperacao(admin, {
        organizationId,
        channelSessionId,
        motivo: "concluida",
        mensagens,
        conversas: Object.keys(tocadas).length,
        desde: imp.desde ?? undefined,
        ate: imp.ate ?? undefined,
      });
    } else {
      await fecharResumoDaRecuperacao(admin, { organizationId, channelSessionId });
    }
  };

  const encerrar = async (
    status: "rodando" | "concluida" | "erro",
    extra: Record<string, unknown> = {},
  ): Promise<ResultadoDaRodada> => {
    const outro = await salvar(status === "rodando" ? extra : { status, ...extra });
    if (outro === null && status !== "rodando") {
      await avisarFimDaQueda(status, typeof extra.erro === "string" ? extra.erro : undefined);
    }
    return { status: outro ?? status, gravadas: desta.gravadas, existentes: desta.existentes };
  };

  // O cursor que vale ao parar por erro é o do último ponto inteiro: o pedaço em
  // andamento é refeito na próxima (a deduplicação absorve a repetição).
  let cursorFirme: CursorDePosicao = { ...cursor };
  let firmes = { ...desta };
  const firmar = () => {
    cursorFirme = { ...cursor };
    firmes = { ...desta };
  };

  const tetoDeChamadas = teto.chamadas ?? TETO_PADRAO.chamadas;
  let chamadas = 0;
  let processadas = 0;
  const relogio = opcoes.relogio ?? Date.now;
  const semTempo = () => opcoes.prazo !== undefined && opcoes.prazo - relogio() < MARGEM_PARA_CHAMADA_MS;
  // O teto e o prazo valem antes de TODA chamada ao canal (página ou download).
  const noTeto = () =>
    desta.conversas >= teto.conversas ||
    processadas >= teto.mensagens ||
    chamadas >= tetoDeChamadas ||
    semTempo();

  try {
    const canal = getWahaClient();
    if (!canal) throw new Error("canal_nao_configurado");
    const { data: sessao, error: erroDaSessao } = await admin
      .from("channel_sessions")
      .select("waha_session_name")
      .eq("id", imp.channel_session_id)
      .eq("organization_id", imp.organization_id)
      .maybeSingle();
    if (erroDaSessao) throw new Error(`sessao_leitura: ${mensagemDeErro(erroDaSessao)}`);
    const nomeNoCanal = (sessao as { waha_session_name?: string } | null)?.waha_session_name;
    if (!nomeNoCanal) throw new Error("sessao_nao_encontrada");

    for (;;) {
      if (noTeto()) return await encerrar("rodando");

      const offsetDaPagina = cursor.indiceConversa;
      chamadas += 1;
      const pagina = await canal.paginaDeConversas(nomeNoCanal, {
        limit: PAGINA_DE_CONVERSAS,
        offset: offsetDaPagina,
      });
      if (pagina.lidas === 0) return await encerrar("concluida", { erro: null });

      for (const conversa of pagina.conversas) {
        if (conversa.posicao < cursor.indiceConversa) continue;
        if (conversa.posicao > cursor.indiceConversa) irParaConversa(conversa.posicao);

        // Conversa sem nada dentro da janela: o canal já diz pela última
        // mensagem, e a página já está em memória (sem nova chamada).
        if (conversa.ultimaEm !== null && conversa.ultimaEm < cursor.desde) {
          irParaConversa(cursor.indiceConversa + 1);
          firmar();
          continue;
        }

        let alvo: { contactId: string; conversationId: string } | null = null;
        // Escopo `so_crm`: a ficha do chat, decidida na 1ª página lida (`undefined` = ainda não).
        // `null` = o chat não tem ficha viva: sai da importação e não gasta o teto de conversas.
        let fichaDaConversa: FichaDoCrm | null | undefined;
        let ignorada = false;
        // Identidades desta conversa já conferidas na trava de apagamento (por rodada).
        const conferidas = new Set<string>();
        // Chat @lid: o telefone pode não vir em mensagem nenhuma do acervo, e quem
        // foi apagado só com telefone voltaria pelo lid.
        let telefoneDoChat: string | null | undefined;
        for (;;) {
          if (noTeto()) return await encerrar("rodando");
          if (telefoneDoChat === undefined) {
            const lidDoChat = parseChatId(conversa.chatId).lid;
            telefoneDoChat = null;
            if (lidDoChat) {
              chamadas += 1;
              telefoneDoChat = await canal.resolvePhoneForLid(nomeNoCanal, lidDoChat, { falhaLanca: true });
              continue;
            }
          }
          const limite = Math.min(PAGINA_DE_MENSAGENS, teto.mensagens - processadas);
          chamadas += 1;
          const { mensagens, lidas } = await canal.paginaDeMensagens(nomeNoCanal, conversa.chatId, {
            limit: limite,
            offset: cursor.offsetMensagens,
            desde: cursor.desde,
          });
          // Escopo `so_crm` (Spec 32 §1): a ficha é decidida na 1ª página, antes de
          // qualquer gravação. Erro na consulta LANÇA (falha fechada) e a rodada para em erro.
          if (
            escopo === "so_crm" &&
            fichaDaConversa === undefined &&
            cursor.fichaContactId &&
            cursor.fichaChatId === conversa.chatId
          ) {
            // Retomada no meio da MESMA conversa: a ficha já foi decidida numa rodada anterior.
            fichaDaConversa = { contactId: cursor.fichaContactId };
          }
          if (escopo === "so_crm" && fichaDaConversa === undefined) {
            fichaDaConversa = await fichaDoCrmParaOChat(admin, {
              organizationId: imp.organization_id,
              telefones: telefonesDoChatParaFicha(conversa.chatId, telefoneDoChat ?? null, mensagens),
              lid: parseChatId(conversa.chatId).lid,
            });
            if (fichaDaConversa) {
              cursor.fichaContactId = fichaDaConversa.contactId;
              cursor.fichaChatId = conversa.chatId;
            }
            if (fichaDaConversa === null) {
              // Sem ficha: a página lida conta em `ignoradas` (só a 1ª página; o resto do
              // chat não é lido) e o chat não entra no teto de conversas.
              desta.ignoradas += lidas;
              ignorada = true;
              break;
            }
          }
          // Só `lidas === 0` é fim: página inteira recusada pelo schema não é.
          if (lidas === 0) {
            if (cursor.conferida || cursor.offsetMensagens === 0) break;
            // Conferida inteira e sem marca: a passada de gravação começa do zero.
            cursor.conferida = true;
            cursor.offsetMensagens = 0;
            firmar();
            continue;
          }

          if (!cursor.conferida) {
            const aConferir = mensagens.filter((p) => p.id && !ehReacao(p));
            if (aConferir.length > 0 && (await titularApagadoNaPagina(admin, imp, conversa.chatId, telefoneDoChat, aConferir, conferidas))) {
              // Apagado a pedido: nada da conversa foi gravado; tudo o que se leu dela fica de fora.
              desta.ignoradas += cursor.offsetMensagens + lidas;
              break;
            }
            processadas += lidas;
            cursor.offsetMensagens += lidas;
            firmar();
            continue;
          }

          // O que o schema recusou também foi lido e não vira linha. Os dois
          // contadores voltam a este ponto se a página for largada para ser refeita.
          const ignoradasAntes = desta.ignoradas;
          const existentesAntes = desta.existentes;
          desta.ignoradas += lidas - mensagens.length;
          const validas: WahaPayload[] = [];
          for (const p of mensagens) {
            if (!p.id || ehReacao(p)) desta.ignoradas += 1;
            // Janela com fim: `ate` é exclusivo. A mensagem cortada não é gravada, mas
            // conta no offset (o `lidas` abaixo), senão a próxima página repetiria.
            else if (!dentroDoFim(p)) desta.ignoradas += 1;
            else validas.push(p);
          }
          if (validas.length > 0 && (await titularApagadoNaPagina(admin, imp, conversa.chatId, telefoneDoChat, validas, conferidas))) {
            // Marca criada depois da passada de conferência: daqui em diante, nada.
            desta.ignoradas += validas.length;
            break;
          }
          if (validas.length > 0) {
            // `so_crm` nunca cria ficha (quem cria é `fn_upsert_wa_contact`, no `todos`):
            // acha só a conversa do contato que já tem ficha.
            const ficha = fichaDaConversa;
            alvo ??=
              escopo === "so_crm"
                ? ficha
                  ? { contactId: ficha.contactId, conversationId: await garantirConversaDoContato(admin, imp, ficha.contactId, conversa.ultimaEm) }
                  : null
                : await garantirContatoEConversa(admin, imp, conversa.chatId, conversa.ultimaEm, validas);
            if (!alvo) {
              // Chat que não é endereçável (nem telefone nem @lid): nada a gravar nele.
              desta.ignoradas += validas.length;
            } else {
              // Soma direto em `desta`: um erro no meio do linha a linha não perde
              // do contador as linhas que já entraram.
              const gravadasAgora = await gravarMensagens(admin, imp, alvo, validas, desta);
              if (origemDaQueda) {
                await registrarRecuperadas(alvo, gravadasAgora);
              }
              const completa = await resolverMidias(admin, imp, canal, nomeNoCanal, conversa.chatId, alvo.conversationId, validas, {
                noTeto,
                contarChamada: () => {
                  chamadas += 1;
                },
                midias,
              });
              if (!completa) {
                // Teto (ou prazo) no meio das mídias: a página inteira é refeita
                // na próxima rodada, então o cursor fica no último ponto firme.
                Object.assign(cursor, cursorFirme);
                desta.ignoradas = ignoradasAntes;
                desta.existentes = existentesAntes;
                return await encerrar("rodando");
              }
            }
          }
          processadas += lidas;
          // Avança pelo que o canal DEVOLVEU, não pelo que foi pedido.
          cursor.offsetMensagens += lidas;
          firmar();
        }

        if (ignorada) {
          // Chat fora do escopo: não conta como conversa feita, e não gasta o teto.
          irParaConversa(cursor.indiceConversa + 1);
          firmar();
          continue;
        }
        desta.conversas += 1;
        irParaConversa(cursor.indiceConversa + 1);
        firmar();
        if (noTeto()) return await encerrar("rodando");
      }

      // Página esgotada: o que sobrou depois da última conversa 1:1 era grupo ou status.
      if (offsetDaPagina + pagina.lidas > cursor.indiceConversa) irParaConversa(offsetDaPagina + pagina.lidas);
      firmar();
    }
  } catch (err) {
    Object.assign(cursor, cursorFirme);
    // `gravadas` fica: o insert aconteceu, e a refeita não o conta de novo.
    Object.assign(desta, { ...firmes, gravadas: desta.gravadas });
    return await encerrar("erro", { erro: mensagemDeErro(err).slice(0, 500) });
  }
}

/**
 * QUEM FOI APAGADO A PEDIDO NÃO VOLTA PELO HISTÓRICO (LGPD; doc 186, B). O
 * celular ainda guarda as conversas de quem pediu para ser apagado;
 */
async function titularApagadoNaPagina(
  admin: SupabaseClient,
  imp: Importacao,
  chatId: string,
  telefoneDoChat: string | null,
  mensagens: WahaPayload[],
  conferidas: Set<string>,
): Promise<boolean> {
  const telefones = new Set<string>();
  const lids = new Set<string>();
  const anotar = (phone: string | null, lid: string | null) => {
    if (phone) telefones.add(canonicalPhoneBR(phone));
    if (lid) lids.add(lid);
  };
  const anotarJid = (jid: string | null | undefined) => {
    if (!jid) return;
    const p = parseChatId(jid);
    anotar(p.phone, p.lid);
  };
  anotarJid(chatId);
  anotar(telefoneDoChat, null);
  for (const p of mensagens) {
    const id = identidadeDoChat(p);
    anotar(id.phone, id.lid);
    anotarJid(id.chatId);
    anotarJid(p._data?.key?.remoteJidAlt);
    anotarJid(p._data?.key?.participantAlt);
  }
  const perguntas = [
    ...[...telefones].map((t) => ({ chave: `t:${t}`, p_telefone: t, p_lid: null })),
    ...[...lids].map((l) => ({ chave: `l:${l}`, p_telefone: null, p_lid: l })),
  ].filter((q) => !conferidas.has(q.chave));
  for (const { chave, p_telefone, p_lid } of perguntas) {
    const { data: apagado, error } = await admin.rpc("fn_titular_apagado_a_pedido" as never, {
      p_org: imp.organization_id,
      p_telefone,
      p_lid,
    } as never);
    if (error) throw new Error(`fn_titular_apagado_a_pedido: ${mensagemDeErro(error)}`);
    // Resposta que não é sim/não também para a rodada: na dúvida, não importa.
    if (typeof apagado !== "boolean") throw new Error("fn_titular_apagado_a_pedido: response without a boolean");
    if (apagado) return true;
    conferidas.add(chave);
  }
  return false;
}

/**
 * Contato pela MESMA RPC e com o MESMO telefone canônico do ingest ao vivo, e
 * conversa pela irmã que não reabre nem distribui.
 */
async function garantirContatoEConversa(
  admin: SupabaseClient,
  imp: Importacao,
  chatId: string,
  ultimaEm: number | null,
  mensagens: WahaPayload[],
): Promise<{ contactId: string; conversationId: string } | null> {
  const identidades = mensagens.map(identidadeDoChat);
  const id = identidades.find((x) => x.phone) ?? identidades[0];
  if (!id || (id.kind !== "phone" && id.kind !== "lid")) return null;
  const nome = mensagens
    .filter((p) => p.fromMe !== true)
    .map((p) => notifyNameOf(p)?.trim().slice(0, 200) || null)
    .find((n) => n) ?? null;

  const { data: contactId, error: erroDoContato } = await admin.rpc("fn_upsert_wa_contact" as never, {
    p_org: imp.organization_id,
    p_kind: id.kind,
    p_phone: id.phone ? canonicalPhoneBR(id.phone) : null,
    p_lid: id.kind === "lid" ? id.lid : null,
    p_chat_id: chatId,
    p_notify: nome,
  } as never);
  if (erroDoContato) throw new Error(`fn_upsert_wa_contact: ${mensagemDeErro(erroDoContato)}`);
  if (!contactId) return null;

  const conversationId = await garantirConversaDoContato(admin, imp, contactId as string, ultimaEm);
  return { contactId: contactId as string, conversationId };
}

/**
 * A conversa do contato, pela irmã que não reabre nem distribui (a mesma do `todos`).
 * Usada sozinha no escopo `so_crm`:
 */
async function garantirConversaDoContato(
  admin: SupabaseClient,
  imp: Importacao,
  contactId: string,
  ultimaEm: number | null,
): Promise<string> {
  const { data: conversationId, error: erroDaConversa } = await admin.rpc(
    "fn_upsert_wa_conversation_importada" as never,
    {
      p_org: imp.organization_id,
      p_contact: contactId,
      p_session: imp.channel_session_id,
      p_last_message_at: ultimaEm !== null ? new Date(ultimaEm * 1000).toISOString() : null,
    } as never,
  );
  if (erroDaConversa) throw new Error(`fn_upsert_wa_conversation_importada: ${mensagemDeErro(erroDaConversa)}`);
  if (!conversationId) throw new Error("fn_upsert_wa_conversation_importada: no id");
  return conversationId as string;
}

/**
 * Consulta antes (por TODOS os candidatos de `external_id`, porque o sufixo do
 * chat muda entre o acervo e o webhook) e insere o resto em lote.
 */
async function gravarMensagens(
  admin: SupabaseClient,
  imp: Importacao,
  alvo: { contactId: string; conversationId: string },
  mensagens: WahaPayload[],
  conta: { gravadas: number; existentes: number },
): Promise<MensagemGravadaDaRodada[]> {
  const candidatos = mensagens.map(candidatosDeExternalId);
  const { data: achadas, error: erroDaConsulta } = await buscaEmLotes(
    [...new Set(candidatos.flat())],
    (lote) =>
      admin
        .from("messages")
        .select("external_id, metadata")
        .eq("organization_id", imp.organization_id)
        .in("external_id", lote),
    { bytesPorLote: BYTES_DE_CANDIDATOS_POR_CONSULTA },
  );
  if (erroDaConsulta) throw new Error(`messages_consulta: ${mensagemDeErro(erroDaConsulta)}`);
  const linhasAchadas = (achadas ?? []) as Array<{ external_id: string | null; metadata?: Record<string, unknown> | null }>;
  const ja = new Set(linhasAchadas.map((m) => m.external_id));
  // Gravadas por ESTA importação numa rodada anterior (página refeita): não contam.
  const proprias = new Set(
    linhasAchadas.filter((m) => m.metadata?.importacao_id === imp.id).map((m) => m.external_id),
  );

  const novas: Array<{ linha: LinhaDeMensagemImportada; p: WahaPayload }> = [];
  const vistos = new Set<string>();
  mensagens.forEach((p, i) => {
    const mapeada = mapearMensagemDoAcervo(p, {
      orgId: imp.organization_id,
      sessionId: imp.channel_session_id,
      contactId: alvo.contactId,
      conversationId: alvo.conversationId,
    });
    const linha = { ...mapeada, metadata: { ...mapeada.metadata, importacao_id: imp.id } };
    const doCandidato = candidatos[i] ?? [];
    if (doCandidato.some((c) => proprias.has(c))) return;
    // Repetida na própria página também é existente: o lote não pode colidir consigo.
    if (doCandidato.some((c) => ja.has(c)) || vistos.has(linha.external_id)) {
      conta.existentes += 1;
      return;
    }
    vistos.add(linha.external_id);
    novas.push({ linha, p });
  });
  if (novas.length === 0) return [];

  const { error: erroDoLote } = await admin
    .from("messages")
    .insert(novas.map((n) => n.linha) as never);
  if (!erroDoLote) {
    conta.gravadas += novas.length;
    return novas.map(comoGravada);
  }
  if ((erroDoLote as { code?: string }).code !== "23505") {
    throw new Error(`messages_insert: ${mensagemDeErro(erroDoLote)}`);
  }

  // Só o que entrou de fato volta: o efeito da queda é por mensagem nova.
  const gravadas: Array<{ linha: LinhaDeMensagemImportada; p: WahaPayload }> = [];
  for (const n of novas) {
    const { error } = await admin.from("messages").insert(n.linha as never);
    if (!error) {
      conta.gravadas += 1;
      gravadas.push(n);
    } else if ((error as { code?: string }).code === "23505") conta.existentes += 1;
    else throw new Error(`messages_insert: ${mensagemDeErro(error)}`);
  }
  return gravadas.map(comoGravada);
}

/** Texto, prévia e nome de uma mensagem que entrou: o que o efeito da queda e o resumo leem. */
function comoGravada(n: { linha: LinhaDeMensagemImportada; p: WahaPayload }): MensagemGravadaDaRodada {
  const texto = bodyOf(n.p);
  return {
    linha: n.linha,
    texto,
    previa: previaDaMensagem(texto, resolveMessageType(n.p)),
    nome: n.p.fromMe === true ? null : (notifyNameOf(n.p)?.trim().slice(0, 200) || null),
  };
}

/** Cliente do canal, só com o que `resolverMidias` usa. */
type CanalDeMidia = {
  baixarMidiaDaMensagem(
    session: string,
    chatId: string,
    messageId: string,
    opts?: { tetoMs?: number },
  ): Promise<{ url: string | null; erro: boolean }>;
};

/**
 * Resolve a mídia (imagem e áudio) das mensagens DESTA página, as recém-gravadas
 * e as que já existiam como `pendente` (página refeita).
 */
async function resolverMidias(
  admin: SupabaseClient,
  imp: Importacao,
  canal: CanalDeMidia,
  nomeNoCanal: string,
  chatId: string,
  conversationId: string,
  mensagens: WahaPayload[],
  ctl: {
    noTeto: () => boolean;
    contarChamada: () => void;
    midias: { baixadas: number; indisponiveis: number };
  },
): Promise<boolean> {
  // external_id candidato -> id da mensagem no canal, só das que o mapeador marca `pendente`.
  const idNoCanal = new Map<string, string>();
  for (const p of mensagens) {
    const linha = mapearMensagemDoAcervo(p, {
      orgId: imp.organization_id,
      sessionId: imp.channel_session_id,
      contactId: "",
      conversationId,
    });
    if (linha.metadata.media_status !== "pendente" || !p.id) continue;
    for (const c of candidatosDeExternalId(p)) idNoCanal.set(c, p.id);
  }
  if (idNoCanal.size === 0) return true;

  const { data, error } = await buscaEmLotes(
    [...idNoCanal.keys()],
    (lote) =>
      admin
        .from("messages")
        .select("id, external_id, metadata")
        .eq("organization_id", imp.organization_id)
        .in("external_id", lote),
    { bytesPorLote: BYTES_DE_CANDIDATOS_POR_CONSULTA },
  );
  if (error) throw new Error(`messages_consulta_midia: ${mensagemDeErro(error)}`);

  const linhas = (data ?? []) as Array<{ id: string; external_id: string; metadata: Record<string, unknown> | null }>;
  let restouPendente = false;
  /** Tentativa sem veredito: conta e, na 3ª, desiste da mídia. */
  const contarTentativa = async (id: string, meta: Record<string, unknown>) => {
    const tentativas = (typeof meta.tentativas_midia === "number" ? meta.tentativas_midia : 0) + 1;
    if (tentativas < LIMITE_DE_TENTATIVAS_DE_MIDIA) {
      await atualizarMensagem(admin, imp, id, { metadata: { ...meta, tentativas_midia: tentativas } });
      restouPendente = true;
      return { tentativas, desistiu: false };
    }
    await atualizarMensagem(admin, imp, id, {
      metadata: { ...meta, tentativas_midia: tentativas, media_status: "indisponivel" },
    });
    ctl.midias.indisponiveis += 1;
    return { tentativas, desistiu: true };
  };
  for (const linha of linhas) {
    const meta = linha.metadata ?? {};
    // Só o que o importador marcou e ainda ninguém resolveu.
    if (meta.historico_importado !== "true" || meta.media_status !== "pendente") continue;
    const messageIdNoCanal = idNoCanal.get(linha.external_id);
    if (!messageIdNoCanal) continue;

    if (ctl.noTeto()) return false;
    ctl.contarChamada();
    let resposta: { url: string | null; erro: boolean };
    try {
      resposta = await canal.baixarMidiaDaMensagem(nomeNoCanal, chatId, messageIdNoCanal, {
        tetoMs: TETO_DO_DOWNLOAD_MS,
      });
    } catch (err) {
      // Limite de 3 tentativas por mensagem: sem ele, uma mídia que o canal
      // recusa SEMPRE (ex.:
      const { desistiu } = await contarTentativa(linha.id, meta);
      if (!desistiu && !ehTempoEsgotado(err)) throw err;
      continue;
    }
    const { url, erro } = resposta;

    if (!url) {
      // `erro: true` é "indisponível, não tente de novo". Sem URL e sem erro o
      // canal não devolveu o arquivo agora (não é veredito):
      if (erro) {
        await atualizarMensagem(admin, imp, linha.id, { metadata: { ...meta, media_status: "indisponivel" } });
        ctl.midias.indisponiveis += 1;
      } else {
        await contarTentativa(linha.id, meta);
      }
      continue;
    }

    // `solicitada` (e não `pendente`) para uma página refeita não pedir de novo; o
    // worker troca por `stored`. Leia-modifique-escreva: `historico_importado` fica.
    await atualizarMensagem(admin, imp, linha.id, {
      media_url: url,
      metadata: { ...meta, media_status: "solicitada" },
    });
    const { error: erroDoEmit } = await admin.rpc("emit_event" as never, {
      p_event_type: "media.persist_requested",
      p_entity_kind: "message",
      p_entity_id: linha.id,
      p_payload: { message_id: linha.id, conversation_id: conversationId },
      p_metadata: { source: "historico_importado" },
      p_organization_id: imp.organization_id,
    } as never);
    if (erroDoEmit) {
      // Desfaz para a próxima rodada tentar de novo; o pedido não saiu.
      await atualizarMensagem(admin, imp, linha.id, { media_url: null, metadata: meta });
      throw new Error(`emit_event: ${mensagemDeErro(erroDoEmit)}`);
    }
    ctl.midias.baixadas += 1;
  }
  return !restouPendente;
}

/** O teto de tempo do pedido estourou (o cliente do WAHA diz `waha_timeout`). */
function ehTempoEsgotado(err: unknown): boolean {
  return err instanceof Error && err.message.startsWith("waha_timeout");
}

async function atualizarMensagem(
  admin: SupabaseClient,
  imp: Importacao,
  id: string,
  patch: Record<string, unknown>,
): Promise<void> {
  const { error } = await admin
    .from("messages")
    .update(patch as never)
    .eq("id", id)
    .eq("organization_id", imp.organization_id);
  if (error) throw new Error(`messages_update_midia: ${mensagemDeErro(error)}`);
}
