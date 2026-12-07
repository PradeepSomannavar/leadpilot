

export interface DemoCondition {
  field: string;
  op: "eq" | "neq" | "contains";
  value: string;
}

export interface DemoAction {
  type: string;
  config: Record<string, unknown>;
}

export interface DemoRule {
  name: string;
  trigger_event: string;
  conditions: DemoCondition[];
  actions: DemoAction[];
}

export const VIP_RULE = "Lead VIP ganha prioridade e cai com o gerente";
export const BUDGET_RULE = "Quem pede orçamento ganha etiqueta";
export const BIRTHDAY_RULE = "Aniversariante volta para o começo do funil";





export function demoRules(target: {
  pipelineId: string | null;
  stageId: string | null;
  managerId: string;
}): DemoRule[] {
  const rules: DemoRule[] = [
    {


      name: VIP_RULE,
      trigger_event: "lead.created",
      conditions: [{ field: "lead.tags", op: "contains", value: "vip" }],
      actions: [
        { type: "add_tag", config: { tags: ["prioridade"] } },
        { type: "assign_owner", config: { user_id: target.managerId } },
      ],
    },
    {


      name: BUDGET_RULE,
      trigger_event: "message.received",
      conditions: [{ field: "event.body_preview", op: "contains", value: "orçamento" }],
      actions: [{ type: "add_tag", config: { tags: ["pediu-orçamento"] } }],
    },
  ];



  if (target.pipelineId && target.stageId) {
    rules.push({
      name: BIRTHDAY_RULE,
      trigger_event: "contact.birthday",
      conditions: [],
      actions: [
        { type: "create_or_move_lead", config: { pipeline_id: target.pipelineId, stage_id: target.stageId } },
      ],
    });
  }
  return rules;
}

export interface ActionResult {
  type: string;
  status: "success" | "failed" | "skipped";
  detail?: Record<string, unknown>;
  error?: string;
}





export interface ExecutionWorld {

  lead?: { tags: string[] };

  mensagem?: string;

  gerenteNaOrganizacao: boolean;

  escritaFalhou?: string;
}

export interface DemoExecution {
  regra: string;
  status: "success" | "partial" | "failed";
  actions_result: ActionResult[];
  horasAtras: number;
  mundo: ExecutionWorld;
}





export function demoHistory(managerId: string): DemoExecution[] {
  return [
    {
      regra: VIP_RULE,
      status: "success",
      actions_result: [
        { type: "add_tag", status: "success", detail: { added: ["prioridade"] } },
        { type: "assign_owner", status: "success", detail: { user_id: managerId } },
      ],
      horasAtras: 2,
      mundo: { lead: { tags: ["vip"] }, gerenteNaOrganizacao: true },
    },
    {
      regra: VIP_RULE,
      status: "partial",
      actions_result: [
        { type: "add_tag", status: "success", detail: { added: ["prioridade"] } },
        { type: "assign_owner", status: "failed", error: "user_not_in_org" },
      ],
      horasAtras: 6,
      mundo: { lead: { tags: ["vip"] }, gerenteNaOrganizacao: false },
    },
    {
      regra: BUDGET_RULE,
      status: "failed",
      actions_result: [{ type: "add_tag", status: "failed", error: "TypeError: fetch failed" }],
      horasAtras: 24,
      mundo: {
        mensagem: "Boa tarde! Queria um orçamento para um evento de 20 pessoas",
        gerenteNaOrganizacao: true,
        escritaFalhou: "TypeError: fetch failed",
      },
    },
  ];
}
