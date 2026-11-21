/** QUANDO O AVISO DE CASO **NÃO** VAI DISPARAR — a regra, pura. */

/**
 * Os doze estados. Tupla e não união solta: `satisfies` e varredura precisam de
 * um valor em runtime, e um código novo sem frase para de compilar na tela.
 */
export const CODIGOS_DO_ESTADO_DO_AVISO = [
  "sem_conexao",
  "so_canal_oficial",
  "oficial_sem_modelo",
  "sem_endereco_publico",
  "conexao_removida",
  "conexao_fora_do_ar",
  "conexao_atende_clientes",
  "casos_desligados",
  "agente_assistido",
  "atendimento_externo",
  "aquecimento",
  "descarte_acontecendo",
] as const;
export type CodigoDoEstadoDoAviso = (typeof CODIGOS_DO_ESTADO_DO_AVISO)[number];

/** A MESMA forma do CHECK `config_aviso_de_caso_e164` (migration 0292). */
const E164 = /^\+[1-9][0-9]{7,14}$/;

/** Quantos dias de recência fazem o descarte valer uma frase na tela. */
export const JANELA_DO_DESCARTE_DIAS = 7;

/** Uma conexão oferecível, já com as duas perguntas que a tela precisa fazer. */
export interface ConexaoParaAviso {
  id: string;
  nome: string;
  /** `channel_sessions.status` — `WORKING` é o único que envia agora. */
  status: string;
  /**
   * CAPACIDADE, nunca provedor: quem resolve é `lib/channels/selectable.ts`.
   * `pnpm lint:channels` reprova nome de provedor fora de `lib/channels/`.
   */
  aceitaMensagemLivre: boolean;
  /** Alguma versão publicada de agente ou roteador fala com cliente por este número. */
  atendeClientes: boolean;
  /**
   * Os modelos aprovados DESTA conexão que servem para levar o aviso
   * (`lib/escalacao/modelo-do-aviso.ts`: uma variável só, no corpo).
   */
  modelos?: ModeloOferecido[];
}

/** Um modelo aprovado que a tela oferece para levar o aviso (migration 9094). */
export interface ModeloOferecido {
  id: string;
  nome: string;
  idioma: string;
  /** O corpo com o marcador da variável — a prévia que a tela mostra. */
  corpo: string;
}

/** COMO o destino do aviso é escolhido (#3803). */
export type ModoDoDestinoNaTela = "fixo" | "responsavel";

/** Uma pessoa da equipe, com o WhatsApp que ela cadastrou — ou `null`. */
export interface MembroDoAvisoNaTela {
  user_id: string;
  nome: string | null;
  /** `null` = a pessoa não cadastrou. É ele que faz o elo cair para o próximo. */
  whatsapp: string | null;
}

/** A configuração como ela está no banco, projetada para a tela. */
export interface ConfiguracaoNaTela {
  /** `null` depois de a conexão ser excluída (`on delete set null` + trigger). */
  channelSessionId: string | null;
  telefone: string;
  rotulo: string | null;
  ligado: boolean;
  respostaWhatsappHabilitada?: boolean;
  /** Ausente = linha anterior ao #3803, e é lida como `fixo`. */
  destinoModo?: ModoDoDestinoNaTela;
  /** `config_aviso_de_caso.modelo_id` (migration 9094). */
  modeloId?: string | null;
}

/** O que o `pacing_ledger` responde sobre o número que ENVIA os avisos. */
export interface AquecimentoDoNumero {
  enviadosHoje: number;
  /** `null` = número fora do aquecimento, sem teto diário. */
  teto: number | null;
  /** ISO do fim do aquecimento; `null` = não dá para dizer quando termina. */
  fimEm: string | null;
}

/** Quantos agentes publicados existem, e quantos deles fazem o quê. */
export interface AgentesPublicados {
  total: number;
  /** Com `cases_enabled = true` na versão publicada. */
  comCasos: number;
  /** Com `operation_mode = 'assisted'`. */
  assistidos: number;
}

/** Tudo o que a regra precisa saber. Nada aqui é lido: é entregue pronto. */
export interface FatosDaTelaDeAviso {
  conexoes: ConexaoParaAviso[];
  config: ConfiguracaoNaTela | null;
  /** `urlPublicaUsavel(env.NEXT_PUBLIC_APP_URL)`, já avaliado no servidor. */
  urlPublicaOk: boolean;
  /** `null` = a consulta não respondeu. Ver o cabeçalho. */
  agentesPublicados: AgentesPublicados | null;
  /** `organizations.settings.ai_dispatch_mode === 'external'`. */
  atendimentoExterno: boolean;
  /** Os contadores do corte da ingestão (onda 6). */
  descarte: { ignoradas: number; ultimaEm: string | null };
  /** `null` = não há conexão escolhida, ou não deu para ler o ledger. */
  aquecimento: AquecimentoDoNumero | null;
  agora: Date;
}

export interface AvisoDaTela {
  codigo: CodigoDoEstadoDoAviso;
  /** `true` ⇒ o switch fica travado. Ver "O que é BLOQUEIO e o que é ALERTA". */
  bloqueia: boolean;
  /** Os números que entram na frase. Nunca texto — a frase é da tela. */
  dados?: Record<string, string | number>;
}

/** `true` quando este texto passaria pelo CHECK do banco. */
export function telefoneDeAvisoValido(bruto: string | null | undefined): boolean {
  return typeof bruto === "string" && E164.test(bruto.trim());
}

/** O que a pessoa digitou, na forma que o banco aceita. */
export function normalizarTelefoneDeAviso(bruto: string): string {
  const digitos = bruto.replace(/\D/g, "");
  return digitos === "" ? "" : `+${digitos}`;
}

/**
 * A conexão serve para mandar o aviso? Texto livre a qualquer hora, ou ao menos
 * um modelo aprovado que leve o aviso (migration 9094).
 */
export function conexaoServeParaAviso(c: ConexaoParaAviso): boolean {
  return c.aceitaMensagemLivre || (c.modelos?.length ?? 0) > 0;
}

/** O modelo escolhido está entre os que servem para esta conexão? */
export function modeloEscolhidoServe(
  c: ConexaoParaAviso,
  modeloId: string | null | undefined,
): boolean {
  if (!modeloId) return false;
  return (c.modelos ?? []).some((m) => m.id === modeloId);
}

/** A conexão escolhida, quando ela ainda existe na lista. */
function conexaoEscolhida(f: FatosDaTelaDeAviso): ConexaoParaAviso | null {
  const id = f.config?.channelSessionId;
  if (!id) return null;
  return f.conexoes.find((c) => c.id === id) ?? null;
}

/**
 * As três condições do switch: uma conexão que MANDA o aviso, um número que o
 * RECEBE e um endereço público para o link abrir.
 */
export function podeLigarOAviso(f: FatosDaTelaDeAviso): boolean {
  if (!f.urlPublicaOk) return false;
  if (!telefoneDeAvisoValido(f.config?.telefone)) return false;
  const canal = conexaoEscolhida(f);
  if (canal === null) return false;
  return canal.aceitaMensagemLivre || modeloEscolhidoServe(canal, f.config?.modeloId);
}

/** Os estados em vigor, do que trava para o que só informa. */
export function avisosDaTela(f: FatosDaTelaDeAviso): AvisoDaTela[] {
  const bloqueios: AvisoDaTela[] = [];
  const alertas: AvisoDaTela[] = [];

  const temAlgumaQueServe = f.conexoes.some(conexaoServeParaAviso);

  // ── Bloqueios ────────────────────────────────────────────────────────────
  if (f.conexoes.length === 0) {
    bloqueios.push({ codigo: "sem_conexao", bloqueia: true });
  } else if (!temAlgumaQueServe) {
    // Há número conectado — ele é que não serve: nenhum manda texto livre e
    // nenhum tem modelo aprovado que leve o aviso.
    bloqueios.push({ codigo: "so_canal_oficial", bloqueia: true });
  }

  if (!f.urlPublicaOk) {
    bloqueios.push({ codigo: "sem_endereco_publico", bloqueia: true });
  }

  // A conexão escolhida sumiu — e ela some de DOIS jeitos, não de um:
  if (f.config && (f.config.channelSessionId === null || conexaoEscolhida(f) === null)) {
    bloqueios.push({ codigo: "conexao_removida", bloqueia: true });
  }

  // A conexão salva só manda modelo, e o modelo escolhido não serve (ou não
  // há escolha):
  const escolhida = conexaoEscolhida(f);
  if (escolhida && !escolhida.aceitaMensagemLivre && !modeloEscolhidoServe(escolhida, f.config?.modeloId)) {
    bloqueios.push({
      codigo: "oficial_sem_modelo",
      bloqueia: true,
      dados: { conexao: escolhida.nome, modelos: escolhida.modelos?.length ?? 0 },
    });
  }

  // ── Alertas ──────────────────────────────────────────────────────────────
  const canal = escolhida;
  if (canal && canal.status !== "WORKING") {
    // Alerta e NÃO bloqueio: a entrega fica `pendente` e o motor reenvia por até
    // 24 h.
    alertas.push({ codigo: "conexao_fora_do_ar", bloqueia: false, dados: { conexao: canal.nome } });
  }
  if (canal?.atendeClientes) {
    alertas.push({
      codigo: "conexao_atende_clientes",
      bloqueia: false,
      dados: { conexao: canal.nome },
    });
  }

  const agentes = f.agentesPublicados;
  if (agentes) {
    // Zero agente publicado e zero agente com casos dizem a MESMA coisa a quem
    // opera: ninguém está autorizado a abrir caso, então nenhum aviso vai sair.
    if (agentes.comCasos === 0) {
      alertas.push({ codigo: "casos_desligados", bloqueia: false });
    } else if (agentes.total > 0 && agentes.assistidos === agentes.total) {
      // TODOS assistidos. Um assistido entre dois não alerta: o outro abre caso,
      // e o alerta seria falso — e alerta falso treina a ignorar o verdadeiro.
      alertas.push({ codigo: "agente_assistido", bloqueia: false });
    }
  }

  if (f.atendimentoExterno) {
    alertas.push({ codigo: "atendimento_externo", bloqueia: false });
  }

  // ── Informativos ─────────────────────────────────────────────────────────
  if (f.aquecimento && f.aquecimento.teto !== null) {
    alertas.push({
      codigo: "aquecimento",
      bloqueia: false,
      dados: {
        enviadosHoje: f.aquecimento.enviadosHoje,
        teto: f.aquecimento.teto,
        ...(f.aquecimento.fimEm ? { fimEm: f.aquecimento.fimEm } : {}),
      },
    });
  }

  // ⚠️ `mensagens_ignoradas` é um contador ACUMULADO desde que o número foi
  // configurado — não uma janela.
  if (f.descarte.ignoradas > 0 && f.descarte.ultimaEm) {
    const quando = Date.parse(f.descarte.ultimaEm);
    const limite = f.agora.getTime() - JANELA_DO_DESCARTE_DIAS * 24 * 60 * 60 * 1000;
    if (Number.isFinite(quando) && quando >= limite) {
      alertas.push({
        codigo: "descarte_acontecendo",
        bloqueia: false,
        dados: {
          ignoradas: f.descarte.ignoradas,
          ultimaEm: f.descarte.ultimaEm,
          // 1 = a opção de responder casos por este número está ligada, e a
          // frase da tela ensina o comando em vez de dizer que tudo é ignorado.
          comandos: f.config?.respostaWhatsappHabilitada ? 1 : 0,
        },
      });
    }
  }

  return [...bloqueios, ...alertas];
}
