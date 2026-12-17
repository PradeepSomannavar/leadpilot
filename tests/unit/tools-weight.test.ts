import type { FlexibleSchema } from "ai";
import { countTokens } from "gpt-tokenizer/encoding/o200k_base";
import type { z } from "zod";
import { describe, expect, it } from "vitest";

import {
  AGENT_TOOL_DEFS,
  SCHEDULE_FOLLOWUP_WITH_DEAL,
} from "@/lib/agent-engine/agent/inbound-turn";
import {
  DEFAULT_SCHEMA_WITHOUT_DEFAULTS,
  schemaForProvider,
} from "@/lib/agent-engine/edge/llm/stable-prefix";
import { shapeToZodObject } from "@/lib/ai/runtime/tools";
import { allTools } from "@/lib/mcp/tools";

const BASE = "linha de base, medida quando a cerca nasceu (2026-10-31)";
const EN = "remedido depois da migração para inglês (2026-12-15)";

const CEILING: Readonly<Record<string, { tokens: number; motivo: string }>> = {
  "crm_list_event_types": { tokens: 204, motivo: BASE },
  "crm_find_free_slots": { tokens: 859, motivo: BASE },
  "crm_list_appointments": { tokens: 1478, motivo: BASE },
  "crm_search_contacts": { tokens: 135, motivo: BASE },
  "crm_get_contact": { tokens: 188, motivo: BASE },
  "crm_propose_contact_field": { tokens: 438, motivo: BASE },
  "crm_list_conversations": { tokens: 283, motivo: BASE },
  "crm_get_conversation": { tokens: 228, motivo: BASE },
  "crm_get_conversation_history": {
    tokens: 240,
    motivo:
      "#4077: a descrição passou a dizer que cada mensagem traz o AUTOR (sent_by_user_id e sent_by_user_name) — sem isso a integração não sabia que o campo existia e atribuía a fala ao 'sistema'",
  },
  "crm_get_queue_status": { tokens: 83, motivo: BASE },
  "crm_list_leads": { tokens: 500, motivo: BASE },
  "crm_get_lead": { tokens: 202, motivo: BASE },
  "crm_list_pipelines": { tokens: 63, motivo: BASE },
  "crm_get_pipeline_forecast": { tokens: 281, motivo: "#4322: a descrição passou a dizer que `truncado: true` marca valores parciais quando o funil passa do teto de leitura; sem isso o agente apresenta um recorte como o total" },
  "crm_search_knowledge": { tokens: 250, motivo: BASE },
  "crm_list_knowledge_sources": { tokens: 73, motivo: EN },
  "crm_list_improvement_proposals": { tokens: 75, motivo: EN },
  "crm_get_org_memory": { tokens: 114, motivo: BASE },
  "crm_save_org_memory": { tokens: 285, motivo: BASE },
  "crm_list_contact_orders": { tokens: 234, motivo: BASE },
  "crm_search_products": { tokens: 362, motivo: BASE },
  "crm_get_honorarios_contrato": { tokens: 253, motivo: BASE },
  "crm_list_honorarios_parcelas": { tokens: 222, motivo: BASE },
  "crm_preparar_proposta": { tokens: 132, motivo: BASE },
  "crm_describe_external_data": { tokens: 300, motivo: BASE },
  "crm_query_external_data": { tokens: 641, motivo: BASE },
  "crm_consultar_receita": { tokens: 403, motivo: BASE },
  "crm_list_privacy_requests": { tokens: 248, motivo: BASE },
  "crm_get_prospecting_site_audit": { tokens: 220, motivo: BASE },
  "crm_list_stages": { tokens: 312, motivo: "+57 de description e agent_stage_hint no retorno (#4319, recorte do #3915): o Operador precisa do CRITÉRIO da etapa para decidir para onde mover o card" },
  "crm_list_tags": { tokens: 94, motivo: EN },
  "crm_list_message_templates": { tokens: 146, motivo: BASE },
  "crm_render_message_template": { tokens: 597, motivo: BASE },
  "crm_list_webhook_sources": { tokens: 83, motivo: EN },
  "crm_list_webhook_source_events": { tokens: 229, motivo: BASE },
  "crm_list_automation_rules": { tokens: 99, motivo: BASE },
  "crm_list_automation_runs": { tokens: 229, motivo: BASE },
  "crm_list_team_members": { tokens: 154, motivo: BASE },
  "crm_list_followups": { tokens: 472, motivo: BASE },
  "crm_list_at_risk_leads": {
    tokens: 255,
    motivo:
      "+6 da dica do argumento (o contact_id do item), devolvida quando o nome da ferramenta de retorno saiu da descrição: o Operador e o MCP externo dependem dela",
  },
  "crm_list_available_attendants": { tokens: 179, motivo: BASE },
  "crm_list_human_cases": { tokens: 150, motivo: EN },
  "crm_get_human_case": { tokens: 208, motivo: BASE },
  "crm_find_and_book_appointment": { tokens: 1028, motivo: BASE },
  "crm_book_appointment": { tokens: 1203, motivo: BASE },
  "crm_reschedule_appointment": { tokens: 572, motivo: BASE },
  "crm_cancel_appointment": { tokens: 275, motivo: BASE },
  "crm_confirm_appointment": { tokens: 318, motivo: BASE },
  "crm_set_appointment_outcome": { tokens: 263, motivo: BASE },
  "crm_create_lead": { tokens: 933, motivo: BASE },
  "crm_update_lead": { tokens: 817, motivo: BASE },
  "crm_move_lead_stage": { tokens: 380, motivo: BASE },
  "crm_retomar_lead": { tokens: 394, motivo: BASE },
  "crm_propose_lead_fields_from_document": { tokens: 583, motivo: BASE },
  "crm_send_whatsapp_message": { tokens: 281, motivo: BASE },
  "crm_send_material": { tokens: 407, motivo: "material da empresa no caminho de mídia (#4129), medida na criação (2026-11-06)" },
  "crm_publish_whatsapp_status": { tokens: 464, motivo: "ferramenta nova do módulo opcional status_whatsapp (#3463), medida na criação (2026-11-10); só é oferecida com o módulo ligado" },
  "crm_start_conversation_and_send": { tokens: 593, motivo: BASE },
  "crm_create_conversation_draft": { tokens: 411, motivo: BASE },
  "crm_set_conversation_sector": { tokens: 383, motivo: "capacidade nova (#3881): a triagem da IA escolhe a FILA da conversa; a descrição precisa nomear os setores de exemplo e as recusas, senão o modelo tenta resolver fila com crm_assign_conversation (que é dono, não setor)" },
  "crm_assign_conversation": { tokens: 380, motivo: "+26 da frase que diz ao modelo que atribuir não interrompe o próprio turno e pode ir junto com a passagem (#3926, veio da main)" },
  "crm_manage_tags": { tokens: 229, motivo: BASE },
  "crm_create_stage": { tokens: 212, motivo: BASE },
  "crm_update_stage": { tokens: 611, motivo: BASE },
  "crm_archive_stage": { tokens: 454, motivo: BASE },
  "crm_create_webhook_source": { tokens: 363, motivo: BASE },
  "crm_set_webhook_source_active": { tokens: 199, motivo: BASE },
  "crm_set_automation_rule_active": { tokens: 232, motivo: BASE },
  "crm_schedule_followup": { tokens: 539, motivo: BASE },
  "crm_enroll_followup_flow": { tokens: 369, motivo: EN },
  "crm_cancel_followup": { tokens: 254, motivo: BASE },
  "crm_close_demand": { tokens: 244, motivo: BASE },
  "crm_propose_reactivation": { tokens: 204, motivo: BASE },
  "crm_add_case_note": { tokens: 216, motivo: BASE },
  "crm_close_human_case": { tokens: 246, motivo: BASE },
  "crm_resume_ai_attendance": { tokens: 228, motivo: BASE },
  "crm_draft_proposal": { tokens: 1059, motivo: BASE },
  "crm_request_human_handoff": { tokens: 583, motivo: BASE },
  "get_lead_context": { tokens: 47, motivo: EN },
  "send_message": { tokens: 422, motivo: "Medição do merge (#4129 + Spec 25 R4): `material_id` e a descrição do anexo da empresa entram no envio nativo ANTES da `imagem_url`, cujo bloco já estava na main — 422 é o peso real dos dois, não a soma dos dois tetos" },
  "update_lead_state": { tokens: 240, motivo: BASE },
  "schedule_followup": { tokens: 200, motivo: BASE },
  "save_lead_note": { tokens: 229, motivo: BASE },
  "get_lead_note": { tokens: 99, motivo: BASE },
  "search_knowledge": { tokens: 131, motivo: BASE },
  "ler_documento": { tokens: 125, motivo: "ferramenta nova do modo leitura_direta (#4133), medida na criação (2026-11-06); " + EN },
  "request_human_handoff": { tokens: 510, motivo: BASE },
  "read_skill_reference": { tokens: 158, motivo: EN },
  "open_human_case": { tokens: 384, motivo: BASE },
  "provide_case_update": { tokens: 106, motivo: EN },
  "send_template": { tokens: 227, motivo: BASE },
  "schedule_followup (com negócio)": { tokens: 314, motivo: BASE },
};

const CEILING_TOTAL = 31362;

const VARIANTE = "schedule_followup (com negócio)";

const TOOLS: ReadonlyArray<{
  chave: string;
  nome: string;
  description: string;
  schema: FlexibleSchema<unknown>;
}> = [
  ...allTools.map((t) => ({
    chave: t.name,
    nome: t.name,
    description: t.description,
    schema: shapeToZodObject(t.inputSchema as Record<string, z.ZodTypeAny>),
  })),
  ...Object.entries(AGENT_TOOL_DEFS).map(([name, d]) => ({
    chave: name,
    nome: name,
    description: d.description,
    schema: d.inputSchema,
  })),
  {
    chave: VARIANTE,
    nome: "schedule_followup",
    description: SCHEDULE_FOLLOWUP_WITH_DEAL.description,
    schema: SCHEDULE_FOLLOWUP_WITH_DEAL.inputSchema,
  },
];

async function measure(): Promise<Map<string, number>> {
  const measurements = new Map<string, number>();
  for (const f of TOOLS) {
    const parameters = await schemaForProvider(f.schema, { semPadrao: DEFAULT_SCHEMA_WITHOUT_DEFAULTS });
    measurements.set(f.chave, countTokens(JSON.stringify({ name: f.nome, description: f.description, parameters })));
  }
  return measurements;
}


function tableSuggested(measurements: Map<string, number>): string {
  const rows = [...measurements].map(([key, n]) => {
    const reason = CEILING[key]?.motivo;
    return `  ${JSON.stringify(key)}: { tokens: ${n}, motivo: ${reason === undefined || reason === BASE ? "BASE" : JSON.stringify(reason)} },`;
  });
  const total = [...measurements.values()].reduce((a, b) => a + b, 0);
  return `\nconst TETO = {\n${rows.join("\n")}\n};\nconst TETO_TOTAL = ${total};\n`;
}

describe("the weight of each tool has a ceiling", () => {
  it("void guard: the fence reaches the catalog, the natives and the variant", async () => {
    const measurements = await measure();
    expect(measurements.size).toBeGreaterThan(50);
    expect(measurements.has("crm_list_appointments")).toBe(true);
    expect(measurements.has("send_message")).toBe(true);
    expect(measurements.has(VARIANTE)).toBe(true);
  });

  it("⭐ each tool fits on the ceiling itself, and the ratchet does not leave the ceiling hanging", async () => {
    const measurements = await measure();
    const problems: string[] = [];
    for (const [key, n] of measurements) {
      const ceiling = CEILING[key];
      if (ceiling === undefined) problems.push(`${key}: sem teto (mede ${n})`);
      else if (n > ceiling.tokens)
        problems.push(`${key}: cresceu ${n - ceiling.tokens} (mede ${n}, teto ${ceiling.tokens}) — suba o teto E reescreva o motivo`);
      else if (n < 0.9 * ceiling.tokens)
        problems.push(`${key}: mede ${n}, abaixo de 90% do teto ${ceiling.tokens} — desça o teto`);
    }
    for (const key of Object.keys(CEILING)) {
      if (!measurements.has(key)) problems.push(`${key}: teto sem ferramenta — apague a linha`);
    }
    expect(problems, tableSuggested(measurements)).toEqual([]);
  });

  it("the sum fits in CEILING_TOTAL", async () => {
    const measurements = await measure();
    const total = [...measurements.values()].reduce((a, b) => a + b, 0);
    expect(total, tableSuggested(measurements)).toBeLessThanOrEqual(CEILING_TOTAL);
  });
});
