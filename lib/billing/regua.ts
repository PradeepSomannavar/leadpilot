import type { DunningNotice, SubscriptionState } from "@/lib/billing/vocabulario";
import { isOperating, suspensionType } from "@/lib/organization/operante";

export const GRACE_PERIOD_FLOOR_DAYS = 5;

const TIME_MS = 3_600_000;
const DAY_MS = 24 * TIME_MS;
const WINDOW_OF_NOTICE_FINAL_MS = 2 * DAY_MS;
const WAIT_AFTER_OF_NOTICE_FINAL_MS = 48 * TIME_MS;
const READ_FRESH_MS = TIME_MS;
const ADVANCE_OF_END_OF_TEST_MS = 3 * DAY_MS;
const REMINDER_OF_SUSPENSION_MS = 7 * DAY_MS;

export interface DunningSubscription {
  readonly estado: SubscriptionState;
  readonly temProvedor: boolean;
  readonly cancelaNoFim: boolean;
  readonly assinaturasVivas: number;
  readonly trialAte: Date | null;
  readonly vencidaDesde: Date | null;
  readonly proximoVencimento: Date | null;
  readonly prazoExtraAte: Date | null;
  readonly ultimoAviso: DunningNotice | null;
  readonly ultimoAvisoEm: Date | null;
  readonly relidaEm: Date | null;
  readonly entradaPendente: boolean;
}

export interface DunningOrganization {
  readonly status: string;
  readonly suspendedKind: string | null;
}

export type DebtSource = "atraso" | "teste" | "cancelamento";

export type DunningAction =
  | { tipo: "nada" }
  | { tipo: "reativar" }
  | { tipo: "suspender"; debitoDesde: Date; origem: DebtSource }
  | { tipo: "avisar"; aviso: DunningNotice; debitoDesde: Date | null; data: Date; origem: DebtSource }
  | { tipo: "cancelar_no_provedor" };

export interface DunningDecision {
  readonly acao: DunningAction;
  readonly estado: SubscriptionState;
  readonly gravarVencidaDesde: Date | null;
}

const NOTHING: DunningAction = { tipo: "nada" };

export function decideDunning(
  a: DunningSubscription,
  org: DunningOrganization,
  now: Date,
  toleranceConfigured: number,
): DunningDecision {
  const t = now.getTime();
  let state = a.estado;
  let expired = a.vencidaDesde;
  let save: Date | null = null;
  const decision = (action: DunningAction): DunningDecision => ({ acao: action, estado: state, gravarVencidaDesde: save });

  const suspension = suspensionType(org.status, org.suspendedKind);
  if (suspension === "administrativa") return decision(NOTHING);
  if (suspension === null && !isOperating(org.status)) {
    const chargesStill = a.temProvedor && a.estado !== "cancelada" && !a.cancelaNoFim;
    return decision(chargesStill ? { tipo: "cancelar_no_provedor" } : NOTHING);
  }

  if (a.entradaPendente && a.estado !== "ativa" && suspension === "cobranca") return decision(NOTHING);

  if (state === "trial" && !a.temProvedor && (a.trialAte === null || a.trialAte.getTime() <= t)) {
    state = "em_atraso";
    expired = a.trialAte ?? now;
    save = expired;
  }

  const suspendedByBilling = suspension === "cobranca";
  if ((state === "ativa" || state === "trial") && suspendedByBilling) return decision({ tipo: "reativar" });

  let debt: Date | null = null;
  if (state === "em_atraso" || (state === "cancelada" && a.proximoVencimento === null)) {
    if (expired === null) {
      expired = now;
      save = now;
    }
    debt = expired;
  } else if (state === "cancelada" && a.proximoVencimento !== null && a.proximoVencimento.getTime() <= t) {
    debt = a.proximoVencimento;
  }

  if (debt !== null) {
    const debtOfTest =
      !a.entradaPendente &&
      (!a.temProvedor ||
        (a.assinaturasVivas === 0 && a.trialAte !== null && expired !== null && expired.getTime() === a.trialAte.getTime()));
    const source: DebtSource = state === "cancelada" ? "cancelamento" : debtOfTest ? "teste" : "atraso";
    if (suspendedByBilling) {
      const sinceLast = t - (a.ultimoAvisoEm?.getTime() ?? 0);
      return decision(
        sinceLast > REMINDER_OF_SUSPENSION_MS
          ? { tipo: "avisar", aviso: "suspensa", debitoDesde: new Date(t - REMINDER_OF_SUSPENSION_MS), data: debt, origem: source }
          : NOTHING,
      );
    }
    const tolerance = Math.max(GRACE_PERIOD_FLOOR_DAYS, Math.trunc(toleranceConfigured)) * DAY_MS;
    const limit = Math.max(
      debt.getTime() + (state === "em_atraso" && source !== "teste" ? tolerance : 0),
      a.prazoExtraAte?.getTime() ?? 0,
    );
    const noticeOfDebt =
      a.ultimoAvisoEm !== null && a.ultimoAvisoEm.getTime() >= debt.getTime()
        ? { aviso: a.ultimoAviso, em: a.ultimoAvisoEm.getTime() }
        : null;
    const noticeFinalIn = noticeOfDebt?.aviso === "suspende_em_breve" ? noticeOfDebt.em : null;
    const readFresh = !a.temProvedor || (a.relidaEm !== null && a.relidaEm.getTime() >= t - READ_FRESH_MS);

    if (t >= limit && noticeFinalIn !== null && t - noticeFinalIn >= WAIT_AFTER_OF_NOTICE_FINAL_MS && readFresh) {
      return decision({ tipo: "suspender", debitoDesde: debt, origem: source });
    }
    const noticeFinalData = noticeOfDebt?.aviso === "suspende_em_breve" || noticeOfDebt?.aviso === "suspensa";
    if (t >= limit - WINDOW_OF_NOTICE_FINAL_MS && !noticeFinalData) {
      const data = new Date(Math.max(limit, t + WAIT_AFTER_OF_NOTICE_FINAL_MS));
      return decision({ tipo: "avisar", aviso: "suspende_em_breve", debitoDesde: debt, data, origem: source });
    }
    if (state === "em_atraso" && noticeOfDebt === null) {
      return decision({ tipo: "avisar", aviso: "venceu", debitoDesde: debt, data: debt, origem: source });
    }
    return decision(NOTHING);
  }

  const endOfTest = a.trialAte?.getTime() ?? null;
  if (
    state === "trial" &&
    a.assinaturasVivas === 0 &&
    a.ultimoAviso === null &&
    endOfTest !== null &&
    endOfTest > t &&
    endOfTest - ADVANCE_OF_END_OF_TEST_MS <= t
  ) {
    return decision({ tipo: "avisar", aviso: "trial_acabando", debitoDesde: null, data: new Date(endOfTest), origem: "teste" });
  }
  return decision(NOTHING);
}
