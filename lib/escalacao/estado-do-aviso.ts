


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


const E_164 = /^\+[1-9][0-9]{7,14}$/;


export const JANELA_DO_DESCARTE_DIAS = 7;


export interface ConexaoParaAviso {
  id: string;
  nome: string;

  status: string;

  aceitaMensagemLivre: boolean;

  atendeClientes: boolean;

  modelos?: ModeloOferecido[];
}


export interface ModeloOferecido {
  id: string;
  nome: string;
  idioma: string;

  corpo: string;
}


export type ModoDoDestinoNaTela = "fixo" | "responsavel";


export interface MembroDoAvisoNaTela {
  user_id: string;
  nome: string | null;

  whatsapp: string | null;
}


export interface ConfiguracaoNaTela {

  channelSessionId: string | null;
  telefone: string;
  rotulo: string | null;
  ligado: boolean;
  respostaWhatsappHabilitada?: boolean;

  destinoModo?: ModoDoDestinoNaTela;

  modeloId?: string | null;
}


export interface AquecimentoDoNumero {
  enviadosHoje: number;

  teto: number | null;

  fimEm: string | null;
}


export interface AgentesPublicados {
  total: number;

  comCasos: number;
  /** Com `operation_mode = 'assisted'`. */
  assistidos: number;
}


export interface FatosDaTelaDeAviso {
  conexoes: ConexaoParaAviso[];
  config: ConfiguracaoNaTela | null;

  urlPublicaOk: boolean;

  agentesPublicados: AgentesPublicados | null;
  /** `organizations.settings.ai_dispatch_mode === 'external'`. */
  atendimentoExterno: boolean;

  descarte: { ignoradas: number; ultimaEm: string | null };

  aquecimento: AquecimentoDoNumero | null;
  agora: Date;
}

export interface AvisoDaTela {
  codigo: CodigoDoEstadoDoAviso;

  bloqueia: boolean;

  dados?: Record<string, string | number>;
}


export function telefoneDeAvisoValido(raw: string | null | undefined): boolean {
  return typeof raw === "string" && E_164.test(raw.trim());
}


export function normalizarTelefoneDeAviso(rawLocal: string): string {
  const digits = rawLocal.replace(/\D/g, "");
  return digits === "" ? "" : `+${digits}`;
}


export function conexaoServeParaAviso(c: ConexaoParaAviso): boolean {
  return c.aceitaMensagemLivre || (c.modelos?.length ?? 0) > 0;
}


export function modeloEscolhidoServe(
  c: ConexaoParaAviso,
  modelId: string | null | undefined,
): boolean {
  if (!modelId) return false;
  return (c.modelos ?? []).some((m) => m.id === modelId);
}


function connectionSelected(f: FatosDaTelaDeAviso): ConexaoParaAviso | null {
  const id = f.config?.channelSessionId;
  if (!id) return null;
  return f.conexoes.find((c) => c.id === id) ?? null;
}


export function podeLigarOAviso(f: FatosDaTelaDeAviso): boolean {
  if (!f.urlPublicaOk) return false;
  if (!telefoneDeAvisoValido(f.config?.telefone)) return false;
  const channel = connectionSelected(f);
  if (channel === null) return false;
  return channel.aceitaMensagemLivre || modeloEscolhidoServe(channel, f.config?.modeloId);
}


export function avisosDaTela(f: FatosDaTelaDeAviso): AvisoDaTela[] {
  const blocks: AvisoDaTela[] = [];
  const alerts: AvisoDaTela[] = [];

  const hasSomeThatServe = f.conexoes.some(conexaoServeParaAviso);


  if (f.conexoes.length === 0) {
    blocks.push({ codigo: "sem_conexao", bloqueia: true });
  } else if (!hasSomeThatServe) {


    blocks.push({ codigo: "so_canal_oficial", bloqueia: true });
  }

  if (!f.urlPublicaOk) {
    blocks.push({ codigo: "sem_endereco_publico", bloqueia: true });
  }


  if (f.config && (f.config.channelSessionId === null || connectionSelected(f) === null)) {
    blocks.push({ codigo: "conexao_removida", bloqueia: true });
  }



  const selected = connectionSelected(f);
  if (selected && !selected.aceitaMensagemLivre && !modeloEscolhidoServe(selected, f.config?.modeloId)) {
    blocks.push({
      codigo: "oficial_sem_modelo",
      bloqueia: true,
      dados: { conexao: selected.nome, modelos: selected.modelos?.length ?? 0 },
    });
  }


  const channelLocal = selected;
  if (channelLocal && channelLocal.status !== "WORKING") {


    alerts.push({ codigo: "conexao_fora_do_ar", bloqueia: false, dados: { conexao: channelLocal.nome } });
  }
  if (channelLocal?.atendeClientes) {
    alerts.push({
      codigo: "conexao_atende_clientes",
      bloqueia: false,
      dados: { conexao: channelLocal.nome },
    });
  }

  const agents = f.agentesPublicados;
  if (agents) {


    if (agents.comCasos === 0) {
      alerts.push({ codigo: "casos_desligados", bloqueia: false });
    } else if (agents.total > 0 && agents.assistidos === agents.total) {


      alerts.push({ codigo: "agente_assistido", bloqueia: false });
    }
  }

  if (f.atendimentoExterno) {
    alerts.push({ codigo: "atendimento_externo", bloqueia: false });
  }

  // ── Informativos ─────────────────────────────────────────────────────────
  if (f.aquecimento && f.aquecimento.teto !== null) {
    alerts.push({
      codigo: "aquecimento",
      bloqueia: false,
      dados: {
        enviadosHoje: f.aquecimento.enviadosHoje,
        teto: f.aquecimento.teto,
        ...(f.aquecimento.fimEm ? { fimEm: f.aquecimento.fimEm } : {}),
      },
    });
  }



  if (f.descarte.ignoradas > 0 && f.descarte.ultimaEm) {
    const when = Date.parse(f.descarte.ultimaEm);
    const limit = f.agora.getTime() - JANELA_DO_DESCARTE_DIAS * 24 * 60 * 60 * 1000;
    if (Number.isFinite(when) && when >= limit) {
      alerts.push({
        codigo: "descarte_acontecendo",
        bloqueia: false,
        dados: {
          ignoradas: f.descarte.ignoradas,
          ultimaEm: f.descarte.ultimaEm,


          comandos: f.config?.respostaWhatsappHabilitada ? 1 : 0,
        },
      });
    }
  }

  return [...blocks, ...alerts];
}
