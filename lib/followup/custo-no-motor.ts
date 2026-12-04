import type { NodeType } from './graph-schema';


export const CUSTO_NO_MOTOR: Record<NodeType, number> = {

  trigger: 1,
  condition: 1,
  internal_task: 1,
  move_lead: 1,
  edit_lead_tag: 1,
  end: 1,

  wait: 2,
  action: 2,
  ai_classify: 2,
  match_reply: 2,


  collect: 1,
  skill: 1,


  repeat: 1,
};


export const TETO_DE_PASSOS_DO_MOTOR = 80;
