import type { Situacao } from "@/lib/cobranca/provedores/contrato";
import type { ErroDeLeitura, EstadoDaAssinatura } from "@/lib/cobranca/vocabulario";

export function traduzirSituacao(s: Situacao, trialUntil: Date | null, now: Date): EstadoDaAssinatura {
  if (s.cancelada && !s.cancelaNoFim) return "cancelada";
  if (s.existe) return s.emAtraso ? "em_atraso" : "ativa";
  if (s.jaPagou) return "cancelada";
  if (s.emTesteNoProvedorAte !== null && s.emTesteNoProvedorAte > now) return "trial";
  return trialUntil !== null && trialUntil > now ? "trial" : "em_atraso";
}

export interface AssinaturaAtual {
  readonly estado: EstadoDaAssinatura;
  readonly planoId: string;
  readonly planoAgendadoId: string | null;
  readonly trialAte: Date | null;
  readonly vencidaDesde: Date | null;
  readonly proximoVencimento: Date | null;
  readonly provedorAssinaturaId: string | null;
}

export interface LeituraAplicada {
  readonly estado: EstadoDaAssinatura;
  readonly mudouEstado: boolean;
  readonly vencidaDesde: Date | null;
  readonly proximoVencimento: Date | null;
  readonly cancelaNoFim: boolean;
  readonly planoId: string;
  readonly planoAgendadoId: string | null;
  readonly planoAplicado: boolean;
  readonly provedorAssinaturaId: string | null;
  readonly assinaturasVivas: number;
  readonly relidaEm: Date;
  readonly ultimoErro: ErroDeLeitura | null;
  /** true → `ultimo_aviso = null, ultimo_aviso_em = null`. */
  readonly zerarAviso: boolean;
  /** true → `checkout_url = null, checkout_expira_em = null, checkout_sessao_id = null`. */
  readonly limparCheckout: boolean;
  readonly descartarAgendado: boolean;
}

function smaller(a: Date, b: Date): Date {
  return a <= b ? a : b;
}

export function aplicarLeitura(current: AssinaturaAtual, s: Situacao, readIn: Date): LeituraAplicada {
  const state = traduzirSituacao(s, current.trialAte, readIn);
  const inDay = state === "ativa" || state === "trial";

  let expiredSince = inDay ? null : current.vencidaDesde;
  if (state === "em_atraso") {
    const ofTestExpired = !s.existe && !s.jaPagou;
    const x = (ofTestExpired ? current.trialAte : s.vencidaDesde) ?? readIn;
    expiredSince = smaller(current.vencidaDesde ?? x, x);
  }

  const periodNewPaid =
    state === "ativa" &&
    s.proximoVencimento !== null &&
    (current.proximoVencimento === null || s.proximoVencimento > current.proximoVencimento || current.estado === "em_atraso");
  const subscriptionDied = state === "cancelada" || current.estado === "cancelada";
  const scheduled = periodNewPaid && !subscriptionDied ? current.planoAgendadoId : null;

  return {
    estado: state,
    mudouEstado: state !== current.estado,
    vencidaDesde: expiredSince,
    proximoVencimento: s.proximoVencimento ?? current.proximoVencimento,
    cancelaNoFim: s.cancelaNoFim,
    planoId: scheduled ?? current.planoId,
    planoAgendadoId: scheduled || subscriptionDied ? null : current.planoAgendadoId,
    planoAplicado: scheduled !== null,
    provedorAssinaturaId: s.assinaturaRef ?? current.provedorAssinaturaId,
    assinaturasVivas: s.assinaturasVivas,
    relidaEm: readIn,
    ultimoErro: s.pagamentoSemAssinaturaViva ? "pagamento_de_assinatura_cancelada" : null,
    zerarAviso: inDay && state !== current.estado,
    limparCheckout: s.assinaturasVivas > 0,
    descartarAgendado: subscriptionDied && current.planoAgendadoId !== null,
  };
}
