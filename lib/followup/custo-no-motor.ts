import type { NodeType } from './graph-schema';

/** O SEGUNDO teto do follow-up: o do MOTOR (#2965). */
export const CUSTO_NO_MOTOR: Record<NodeType, number> = {
  // Um tick para atravessar (ou concluir).
  trigger: 1,
  condition: 1,
  internal_task: 1,
  move_lead: 1,
  edit_lead_tag: 1,
  end: 1,
  // Dois ticks: arma e fecha.
  wait: 2,
  action: 2,
  ai_classify: 2,
  match_reply: 2,
  // Roteiro de atendimento: outro motor (o do turno, não o do relógio) — aqui é
  // passagem, um tick.
  collect: 1,
  skill: 1,
  // `repeat` é CICLO: quantas voltas o lead faz na resposta decide o custo, e por
  // isso o caminho por ele não é uma soma linear.
  repeat: 1,
};

/**
 * O teto de ticks do motor. É o MESMO número de `MAX_STEPS` em `engine.ts` — que
 * passou a importá-lo daqui, para as duas pontas não poderem divergir:
 */
export const TETO_DE_PASSOS_DO_MOTOR = 80;
