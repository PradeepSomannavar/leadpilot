import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

const PAIRS: Array<{
  tabela: string;
  coluna: string;
  arquivo: string;
  simbolo: string;
}> = [
  {
    tabela: "ad_platform_connections",
    coluna: "google_api",
    arquivo: "lib/plataformas-de-anuncio/types.ts",
    simbolo: "ApiDeConversaoGoogle",
  },
  {
    tabela: "extension_operations",
    coluna: "kind",


    arquivo: "lib/extensions/vocabulario.ts",
    simbolo: "EXTENSION_OPERATION_KINDS",
  },
  {
    tabela: "extension_operations",
    coluna: "status",
    arquivo: "lib/extensions/vocabulario.ts",
    simbolo: "EXTENSION_OPERATION_STATUSES",
  },
  {
    tabela: "crm_lead_activities",
    coluna: "actor_kind",
    // lib/leads/activity-emitter.ts → ActivityActorKind
    arquivo: "lib/leads/activity-emitter.ts",
    simbolo: "ActivityActorKind",
  },
  {
    tabela: "crm_leads",
    coluna: "owner_kind",
    // lib/types/leads.ts → OwnerKind (`null` in the type means no owner, and

    arquivo: "lib/types/leads.ts",
    simbolo: "OwnerKind",
  },
  {
    tabela: "crm_lead_scores",
    coluna: "ai_probability_band",
    arquivo: "lib/kanban/score-band.ts",
    simbolo: "ScoreBand",
  },
  {
    tabela: "crm_leads",
    coluna: "status",
    arquivo: "lib/types/leads.ts",
    simbolo: "LeadStatus",
  },
  {
    tabela: "ai_invocations",
    coluna: "invocation_kind",
    arquivo: "lib/ai/log-invocation.ts",
    simbolo: "InvocationKind",
  },
  {
    tabela: "agent_inbox_items",
    coluna: "kind",
    arquivo: "lib/agent-engine/db/repository.ts",
    simbolo: "InboxKind",
  },
  {
    tabela: "agent_case_events",
    coluna: "kind",
    arquivo: "lib/agent-engine/agent/human-cases.ts",
    simbolo: "CaseEventKind",
  },
  {
    tabela: "system_update_runs",
    coluna: "status",
    // lib/system/update-run.ts → RunStatus
    arquivo: "lib/system/update-run.ts",
    simbolo: "RunStatus",
  },
  {
    tabela: "system_update_runs",
    coluna: "last_step",
    // lib/system/update-run.ts → RunStep
    arquivo: "lib/system/update-run.ts",
    simbolo: "RunStep",
  },
  {
    tabela: "channel_sessions",
    coluna: "provider",
    arquivo: "lib/channels/types.ts",
    simbolo: "ChannelProvider",
  },
  {
    tabela: "messages",
    coluna: "sent_via",
    // lib/types/messaging.ts → SentVia. The union no longer lives inline in Message

    arquivo: "lib/types/messaging.ts",
    simbolo: "SentVia",
  },
  {
    tabela: "followup_enrollments",
    coluna: "status",
    arquivo: "hooks/followup/useFollowupQueue.ts",
    simbolo: "FollowupEnrollmentStatus",
  },
  {
    tabela: "ai_budgets",
    coluna: "enforcement_mode",
    arquivo: "lib/agent-engine/edge/llm/orcamento.ts",
    simbolo: "ModoDeOrcamento",
  },
  {
    tabela: "followup_flow_pointers",
    coluna: "surface",
    arquivo: "lib/followup/api-schemas.ts",
    simbolo: "FOLLOWUP_FLOW_SURFACES",
  },
  {
    tabela: "webhook_lead_captures",
    coluna: "outcome",
    arquivo: "lib/schemas/lead-captures.ts",
    simbolo: "DESFECHOS_DA_CAPTACAO",
  },
  {
    tabela: "automation_rule_runs",
    coluna: "status",
    arquivo: "hooks/webhooks/useAutomationRules.ts",
    simbolo: "AutomationRunStatus",
  },
  {
    tabela: "crm_tasks",
    coluna: "priority",
    arquivo: "lib/tarefas/tipos.ts",
    simbolo: "PRIORIDADES_DA_TAREFA",
  },
  {
    tabela: "crm_tasks",
    coluna: "status",
    // lib/tarefas/tipos.ts → SITUACOES_DA_TAREFA.
    arquivo: "lib/tarefas/tipos.ts",
    simbolo: "SITUACOES_DA_TAREFA",
  },


  {
    tabela: "voice_calls",
    coluna: "direction",
    // lib/voip/call-vocabulary.ts -> CallDirection
    arquivo: "lib/voip/call-vocabulary.ts",
    simbolo: "CallDirection",
  },
  {
    tabela: "voice_calls",
    coluna: "handled_by",
    // lib/voip/call-vocabulary.ts -> CallHandledBy
    arquivo: "lib/voip/call-vocabulary.ts",
    simbolo: "CallHandledBy",
  },
  {
    tabela: "phone_numbers",
    coluna: "routing_mode",
    // lib/voip/call-vocabulary.ts -> PhoneNumberRoutingMode
    arquivo: "lib/voip/call-vocabulary.ts",
    simbolo: "PhoneNumberRoutingMode",
  },
  {
    tabela: "ai_agents",
    coluna: "channel",
    // lib/voip/call-vocabulary.ts -> AiAgentChannel
    arquivo: "lib/voip/call-vocabulary.ts",
    simbolo: "AiAgentChannel",
  },
  {
    tabela: "agent_case_chat_messages",
    coluna: "author_kind",
    arquivo: "lib/ai/conversa-do-caso/vocabulario.ts",
    simbolo: "CASE_CHAT_AUTHOR_KINDS",
  },
  {
    tabela: "knowledge_searches",
    coluna: "author_kind",
    arquivo: "lib/ai/knowledge/busca.ts",
    simbolo: "KNOWLEDGE_SEARCH_AUTHOR_KINDS",
  },
  {
    tabela: "passagens_de_atendimento",
    coluna: "motor",
    arquivo: "lib/escalacao/passagem.ts",
    simbolo: "MOTORES_DA_PASSAGEM",
  },
  {
    tabela: "passagens_de_atendimento",
    coluna: "origem",
    arquivo: "lib/escalacao/passagem.ts",
    simbolo: "ORIGENS_DA_PASSAGEM",
  },
  {
    tabela: "passagens_de_atendimento",
    coluna: "motivo_codigo",
    arquivo: "lib/escalacao/passagem.ts",
    simbolo: "MOTIVOS_DA_PASSAGEM",
  },
  {
    tabela: "passagens_de_atendimento",
    coluna: "aviso_motivo_codigo",
    arquivo: "lib/escalacao/passagem.ts",
    simbolo: "MOTIVOS_DO_AVISO",
  },
  {
    tabela: "entregas_de_aviso_de_caso",
    coluna: "status",
    arquivo: "lib/escalacao/vocabulario-do-aviso.ts",
    simbolo: "STATUS_DA_ENTREGA_DE_AVISO",
  },
  {
    tabela: "entregas_de_aviso_de_caso",
    coluna: "erro_codigo",
    arquivo: "lib/escalacao/vocabulario-do-aviso.ts",
    simbolo: "ERROS_DA_ENTREGA_DE_AVISO",
  },
  {
    tabela: "entregas_de_aviso_de_agendamento",
    coluna: "status",


    arquivo: "lib/agenda/vocabulario-do-aviso-de-agendamento.ts",
    simbolo: "STATUS_DA_ENTREGA_DE_AGENDAMENTO",
  },
  {
    tabela: "entregas_de_aviso_de_agendamento",
    coluna: "tipo",

    arquivo: "lib/agenda/vocabulario-do-aviso-de-agendamento.ts",
    simbolo: "TIPOS_DA_ENTREGA_DE_AGENDAMENTO",
  },
  {
    tabela: "entregas_de_aviso_de_agendamento",
    coluna: "alvo",

    arquivo: "lib/agenda/vocabulario-do-aviso-de-agendamento.ts",
    simbolo: "ALVOS_DA_ENTREGA_DE_AGENDAMENTO",
  },
  {
    tabela: "entregas_de_aviso_de_agendamento",
    coluna: "evento",


    arquivo: "lib/agenda/vocabulario-do-aviso-de-agendamento.ts",
    simbolo: "EVENTOS_DO_AVISO_DE_AGENDAMENTO",
  },
  {
    tabela: "entregas_de_aviso_de_agendamento",
    coluna: "erro_codigo",


    arquivo: "lib/escalacao/vocabulario-do-aviso.ts",
    simbolo: "ERROS_DA_ENTREGA_DE_AVISO",
  },
  {
    tabela: "team_invites",
    coluna: "role",
    arquivo: "lib/schemas/team.ts",
    simbolo: "ROLES",
  },
  {
    tabela: "organizations",
    coluna: "suspended_kind",
    arquivo: "lib/organizacao/operante.ts",
    simbolo: "TIPOS_DE_SUSPENSAO",
  },
  {
    tabela: "cobranca_planos",
    coluna: "intervalo",
    // lib/cobranca/vocabulario.ts. The seven billing pairs are born in the SAME

    arquivo: "lib/cobranca/vocabulario.ts",
    simbolo: "INTERVALOS",
  },
  {
    tabela: "cobranca_planos",
    coluna: "moeda",


    arquivo: "lib/cobranca/vocabulario.ts",
    simbolo: "MOEDAS",
  },
  {
    tabela: "cobranca_assinaturas",
    coluna: "estado",
    arquivo: "lib/cobranca/vocabulario.ts",
    simbolo: "ESTADOS_DA_ASSINATURA",
  },
  {

    tabela: "pagamento_recebimentos",
    coluna: "status",
    arquivo: "lib/pagamentos/vocabulario.ts",
    simbolo: "SITUACOES_DO_RECEBIMENTO",
  },
  {
    tabela: "cobranca_assinaturas",
    coluna: "provedor",
    arquivo: "lib/cobranca/vocabulario.ts",
    simbolo: "PROVEDORES_DE_COBRANCA",
  },
  {
    tabela: "cobranca_assinaturas",
    coluna: "modo",
    arquivo: "lib/cobranca/vocabulario.ts",
    simbolo: "MODOS",
  },
  {
    tabela: "cobranca_assinaturas",
    coluna: "ultimo_aviso",
    arquivo: "lib/cobranca/vocabulario.ts",
    simbolo: "AVISOS_DA_REGUA",
  },
  {
    tabela: "cobranca_assinaturas",
    coluna: "ultimo_erro",
    arquivo: "lib/cobranca/vocabulario.ts",
    simbolo: "ERROS_DE_LEITURA",
  },
  {
    tabela: "before_send_traces",
    coluna: "tipo_envio",
    arquivo: "lib/agent-engine/guardrails/before-send.ts",
    simbolo: "TipoDeEnvio",
  },
  {
    tabela: "campaign_recipients",
    coluna: "status",
    arquivo: "lib/campanhas/tipos.ts",
    simbolo: "STATUS_DO_DESTINATARIO",
  },
  {
    tabela: "campaigns",
    coluna: "message_mode",
    arquivo: "lib/campanhas/tipos.ts",
    simbolo: "MODOS_DA_MENSAGEM",
  },
  {
    tabela: "campaigns",
    coluna: "velocidade",
    arquivo: "lib/campanhas/tipos.ts",
    simbolo: "VELOCIDADES_DA_CAMPANHA",
  },
  {
    tabela: "external_db_connections",
    coluna: "source_mode",
    arquivo: "lib/external-db/types.ts",
    simbolo: "ModoDeFontes",
  },
  {
    tabela: "external_db_connections",
    coluna: "db_type",
    arquivo: "lib/external-db/types.ts",
    simbolo: "TipoBanco",
  },
];


function desembrulha(expr: string): string {
  let e = expr.trim();
  while (e.startsWith("(") && e.endsWith(")")) {
    let level = 0;
    let closesInEnd = true;
    for (let i = 0; i < e.length; i++) {
      if (e[i] === "(") level++;
      else if (e[i] === ")") {
        level--;
        if (level === 0 && i < e.length - 1) {
          closesInEnd = false;
          break;
        }
      }
    }
    if (!closesInEnd) break;
    e = e.slice(1, -1).trim();
  }
  return e;
}

function literalsIfDefine(def: string, column: string): string[] | null {
  const withoutCheck = desembrulha(def.trim().replace(/^CHECK\s*/i, ""));
  const col = column.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");


  const withoutNulo = desembrulha(
    desembrulha(withoutCheck).replace(new RegExp(`^\\(?${col}\\)?\\s+IS NULL\\)?\\s+OR\\s+`, "i"), ""),
  );

  const m = new RegExp(`^\\(?${col}\\)?\\s*=\\s*ANY\\s*\\(ARRAY\\[(.+)\\]\\)$`, "is").exec(withoutNulo);
  if (!m) return null;
  return [...m[1]!.matchAll(/'([^']+)'::text/g)].map((x) => x[1]!).sort();
}

function valuesOfCheck(table: string, column: string): string[] {
  const bruto = sql(
    `select pg_get_constraintdef(k.oid)
       from pg_constraint k
       join pg_class c on c.oid = k.conrelid
       join pg_attribute a on a.attrelid = c.oid and a.attnum = any(k.conkey)
      where k.contype = 'c'
        and c.relname = '${table}'
        and a.attname = '${column}'
      order by k.conname`,
  );

  const definidoras = bruto
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((def) => ({ def, valores: literalsIfDefine(def, column) }))
    .filter((x): x is { def: string; valores: string[] } => x.valores !== null);

  if (definidoras.length > 1) {
    throw new Error(
      `${table}.${column}: ${definidoras.length} constraints DEFINEM o vocabulário — ` +
        `me recuso a escolher uma, porque escolher errado dá veredito falso sobre ` +
        `todos os pares. Constraints:\n` +
        definidoras.map((d) => `  ${d.def}`).join("\n"),
    );
  }
  return definidoras[0]?.valores ?? [];
}

function literalsOfUnionType(file: string, symbol: string): string[] {
  let source: string;
  try {
    source = readFileSync(file, "utf8");
  } catch {
    throw new Error(
      `extrator de vocabulário: não consegui ler ${file} (par ${symbol}). ` +
        `O arquivo mudou de lugar? Corrigir o caminho é o conserto; apagar o par NÃO.`,
    );
  }

  const withoutComments = source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, " ");

  const decl =
    new RegExp(`type\\s+${symbol}\\s*=([^;]*);`, "s").exec(withoutComments) ??
    new RegExp(`const\\s+${symbol}\\s*=\\s*(\\[[^\\]]*\\])\\s*as\\s+const`, "s").exec(
      withoutComments,
    );
  if (!decl) {
    throw new Error(
      `extrator de vocabulário: não achei \`type ${symbol} = ...;\` nem ` +
        `\`const ${symbol} = [...] as const\` em ${file}. Se o símbolo mudou de nome ou ` +
        `de forma, ENSINE O EXTRATOR — deixar isto falhar em silêncio devolveria lista vazia ` +
        `e o par passaria sem ler nada.`,
    );
  }



  const body = decl[1]!.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, " ");
  const values = [...body.matchAll(/['"]([^'"]+)['"]/g)].map((m) => m[1]!);

  if (values.length === 0) {
    throw new Error(
      `extrator de vocabulário: \`type ${symbol}\` em ${file} não rendeu literal nenhum. ` +
        `Isso é falha do INSTRUMENTO, não vocabulário vazio — union type de vocabulário ` +
        `sem membro não existe.`,
    );
  }
  return [...values].sort();
}

describe("vocabulary: bank × TypeScript", () => {
  it("the pairs table cannot be empty", () => {


    expect(PAIRS.length).toBeGreaterThan(0);
  });

  for (const pair of PAIRS) {
    it(`${pair.tabela}.${pair.coluna} accepts exactly what ${pair.simbolo} (${pair.arquivo}) declares`, () => {
      const inDatabase = valuesOfCheck(pair.tabela, pair.coluna);
      expect(
        inDatabase.length,
        `${pair.tabela}.${pair.coluna} não tem CHECK de conjunto — ou a coluna mudou, ou o par saiu da lista`,
      ).toBeGreaterThan(0);

      const inTs = literalsOfUnionType(pair.arquivo, pair.simbolo);
      expect(
        inDatabase,
        `divergência de vocabulário — o compilador NÃO pega esta:\n` +
          `  banco aceita: ${inDatabase.join(", ")}\n` +
          `  ${pair.simbolo} (${pair.arquivo}) declara: ${inTs.join(", ")}`,
      ).toEqual(inTs);
    });
  }
});
