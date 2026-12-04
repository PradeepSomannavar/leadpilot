

export interface CondicaoDeDemonstracao {
  field: string;
  op: "eq" | "neq" | "contains";
  value: string;
}

export interface AcaoDeDemonstracao {
  type: string;
  config: Record<string, unknown>;
}

export interface RegraDeDemonstracao {
  name: string;
  trigger_event: string;
  conditions: CondicaoDeDemonstracao[];
  actions: AcaoDeDemonstracao[];
}

export const REGRA_VIP = "Lead VIP ganha prioridade e cai com o gerente";
export const REGRA_ORCAMENTO = "Quem pede orçamento ganha etiqueta";
export const REGRA_ANIVERSARIO = "Aniversariante volta para o começo do funil";





export function regrasDeDemonstracao(target: {
  pipelineId: string | null;
  stageId: string | null;
  managerId: string;
}): RegraDeDemonstracao[] {
  const rules: RegraDeDemonstracao[] = [
    {


      name: REGRA_VIP,
      trigger_event: "lead.created",
      conditions: [{ field: "lead.tags", op: "contains", value: "vip" }],
      actions: [
        { type: "add_tag", config: { tags: ["prioridade"] } },
        { type: "assign_owner", config: { user_id: target.managerId } },
      ],
    },
    {


      name: REGRA_ORCAMENTO,
      trigger_event: "message.received",
      conditions: [{ field: "event.body_preview", op: "contains", value: "orçamento" }],
      actions: [{ type: "add_tag", config: { tags: ["pediu-orçamento"] } }],
    },
  ];



  if (target.pipelineId && target.stageId) {
    rules.push({
      name: REGRA_ANIVERSARIO,
      trigger_event: "contact.birthday",
      conditions: [],
      actions: [
        { type: "create_or_move_lead", config: { pipeline_id: target.pipelineId, stage_id: target.stageId } },
      ],
    });
  }
  return rules;
}

export interface ResultadoDeAcao {
  type: string;
  status: "success" | "failed" | "skipped";
  detail?: Record<string, unknown>;
  error?: string;
}





export interface MundoDaExecucao {

  lead?: { tags: string[] };

  mensagem?: string;

  gerenteNaOrganizacao: boolean;

  escritaFalhou?: string;
}

export interface ExecucaoDeDemonstracao {
  regra: string;
  status: "success" | "partial" | "failed";
  actions_result: ResultadoDeAcao[];
  horasAtras: number;
  mundo: MundoDaExecucao;
}





export function historicoDeDemonstracao(managerId: string): ExecucaoDeDemonstracao[] {
  return [
    {
      regra: REGRA_VIP,
      status: "success",
      actions_result: [
        { type: "add_tag", status: "success", detail: { added: ["prioridade"] } },
        { type: "assign_owner", status: "success", detail: { user_id: managerId } },
      ],
      horasAtras: 2,
      mundo: { lead: { tags: ["vip"] }, gerenteNaOrganizacao: true },
    },
    {
      regra: REGRA_VIP,
      status: "partial",
      actions_result: [
        { type: "add_tag", status: "success", detail: { added: ["prioridade"] } },
        { type: "assign_owner", status: "failed", error: "user_not_in_org" },
      ],
      horasAtras: 6,
      mundo: { lead: { tags: ["vip"] }, gerenteNaOrganizacao: false },
    },
    {
      regra: REGRA_ORCAMENTO,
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
