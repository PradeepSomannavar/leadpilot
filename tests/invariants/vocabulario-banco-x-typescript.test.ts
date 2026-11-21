import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

const PARES: Array<{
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
    // O recibo das extensões (0271). Quatro cópias no TypeScript viraram uma; um kind
    // novo que nascesse só no banco faria o navegador descartar o recibo como inválido.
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
    // lib/types/leads.ts → OwnerKind (o `null` do tipo é a ausência de dono, e
    // não um valor do CHECK — por isso não entra na lista).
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
    // lib/types/messaging.ts → SentVia. A union deixa de viver inline em Message
    // para o gate ler a fonte real em vez de manter uma terceira lista manual.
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
  // Módulo VoIP (0347/0348) — status fica de fora: é vocabulário de terceiro
  // (binário WaCalls, compartilhado), mapeado na API — não é 1:1 com TS aqui.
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
    // Migration 0707, no MESMO commit: um status só no CHECK seria linha que a
    // tela não rotula; só no TypeScript, `23514` no UPDATE depois do envio.
    arquivo: "lib/agenda/vocabulario-do-aviso-de-agendamento.ts",
    simbolo: "STATUS_DA_ENTREGA_DE_AGENDAMENTO",
  },
  {
    tabela: "entregas_de_aviso_de_agendamento",
    coluna: "tipo",
    // Migration 0707: aviso de um evento, ou o resumo das 7h.
    arquivo: "lib/agenda/vocabulario-do-aviso-de-agendamento.ts",
    simbolo: "TIPOS_DA_ENTREGA_DE_AGENDAMENTO",
  },
  {
    tabela: "entregas_de_aviso_de_agendamento",
    coluna: "alvo",
    // Migration 9060: o número do dono ou o grupo da equipe.
    arquivo: "lib/agenda/vocabulario-do-aviso-de-agendamento.ts",
    simbolo: "ALVOS_DA_ENTREGA_DE_AGENDAMENTO",
  },
  {
    tabela: "entregas_de_aviso_de_agendamento",
    coluna: "evento",
    // Migration 0707: os três eventos da agenda que o aviso escuta. Coluna
    // `null`-ável (o resumo não tem evento), CHECK na forma `IS NULL OR`.
    arquivo: "lib/agenda/vocabulario-do-aviso-de-agendamento.ts",
    simbolo: "EVENTOS_DO_AVISO_DE_AGENDAMENTO",
  },
  {
    tabela: "entregas_de_aviso_de_agendamento",
    coluna: "erro_codigo",
    // Migration 0707: o MESMO vocabulário do aviso de caso — mesmo canal, mesmo
    // transporte, mesmas causas.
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
    // lib/cobranca/vocabulario.ts. Os sete pares da cobrança nascem no MESMO
    // commit da migration 0583.
    arquivo: "lib/cobranca/vocabulario.ts",
    simbolo: "INTERVALOS",
  },
  {
    tabela: "cobranca_planos",
    coluna: "moeda",
    // O CHECK é escrito como `= any (array[...])` para o extrator abaixo o ler
    // como DEFINIÇÃO de vocabulário (um `= 'BRL'` solto não casa).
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
    // Migration 9312 (#3509): o estado do recebimento do cliente final.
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

/** Tira um nível de parênteses externos, se ele envolver a expressão inteira. */
function desembrulha(expr: string): string {
  let e = expr.trim();
  while (e.startsWith("(") && e.endsWith(")")) {
    let nivel = 0;
    let fechaNoFim = true;
    for (let i = 0; i < e.length; i++) {
      if (e[i] === "(") nivel++;
      else if (e[i] === ")") {
        nivel--;
        if (nivel === 0 && i < e.length - 1) {
          fechaNoFim = false;
          break;
        }
      }
    }
    if (!fechaNoFim) break;
    e = e.slice(1, -1).trim();
  }
  return e;
}

function literaisSeDefine(def: string, coluna: string): string[] | null {
  const semCheck = desembrulha(def.trim().replace(/^CHECK\s*/i, ""));
  const col = coluna.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  // "col IS NULL OR <resto>" — a permissão de nulo não descaracteriza a definição.
  const semNulo = desembrulha(
    desembrulha(semCheck).replace(new RegExp(`^\\(?${col}\\)?\\s+IS NULL\\)?\\s+OR\\s+`, "i"), ""),
  );

  const m = new RegExp(`^\\(?${col}\\)?\\s*=\\s*ANY\\s*\\(ARRAY\\[(.+)\\]\\)$`, "is").exec(semNulo);
  if (!m) return null;
  return [...m[1]!.matchAll(/'([^']+)'::text/g)].map((x) => x[1]!).sort();
}

function valoresDoCheck(tabela: string, coluna: string): string[] {
  const bruto = sql(
    `select pg_get_constraintdef(k.oid)
       from pg_constraint k
       join pg_class c on c.oid = k.conrelid
       join pg_attribute a on a.attrelid = c.oid and a.attnum = any(k.conkey)
      where k.contype = 'c'
        and c.relname = '${tabela}'
        and a.attname = '${coluna}'
      order by k.conname`,
  );

  const definidoras = bruto
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((def) => ({ def, valores: literaisSeDefine(def, coluna) }))
    .filter((x): x is { def: string; valores: string[] } => x.valores !== null);

  if (definidoras.length > 1) {
    throw new Error(
      `${tabela}.${coluna}: ${definidoras.length} constraints DEFINEM o vocabulário — ` +
        `me recuso a escolher uma, porque escolher errado dá veredito falso sobre ` +
        `todos os pares. Constraints:\n` +
        definidoras.map((d) => `  ${d.def}`).join("\n"),
    );
  }
  return definidoras[0]?.valores ?? [];
}

function literaisDoUnionType(arquivo: string, simbolo: string): string[] {
  let fonte: string;
  try {
    fonte = readFileSync(arquivo, "utf8");
  } catch {
    throw new Error(
      `extrator de vocabulário: não consegui ler ${arquivo} (par ${simbolo}). ` +
        `O arquivo mudou de lugar? Corrigir o caminho é o conserto; apagar o par NÃO.`,
    );
  }

  const semComentarios = fonte.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, " ");

  const decl =
    new RegExp(`type\\s+${simbolo}\\s*=([^;]*);`, "s").exec(semComentarios) ??
    new RegExp(`const\\s+${simbolo}\\s*=\\s*(\\[[^\\]]*\\])\\s*as\\s+const`, "s").exec(
      semComentarios,
    );
  if (!decl) {
    throw new Error(
      `extrator de vocabulário: não achei \`type ${simbolo} = ...;\` nem ` +
        `\`const ${simbolo} = [...] as const\` em ${arquivo}. Se o símbolo mudou de nome ou ` +
        `de forma, ENSINE O EXTRATOR — deixar isto falhar em silêncio devolveria lista vazia ` +
        `e o par passaria sem ler nada.`,
    );
  }

  // Comentários saem ANTES da extração: um `// "user" era o default` no meio do
  // union entraria como valor e o par reprovaria por motivo falso.
  const corpo = decl[1]!.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, " ");
  const valores = [...corpo.matchAll(/['"]([^'"]+)['"]/g)].map((m) => m[1]!);

  if (valores.length === 0) {
    throw new Error(
      `extrator de vocabulário: \`type ${simbolo}\` em ${arquivo} não rendeu literal nenhum. ` +
        `Isso é falha do INSTRUMENTO, não vocabulário vazio — union type de vocabulário ` +
        `sem membro não existe.`,
    );
  }
  return [...valores].sort();
}

describe("vocabulário: banco × TypeScript", () => {
  it("a tabela de pares não pode vir vazia", () => {
    // Sem esta guarda, esvaziar PARES faria a suíte passar sem verificar nada —
    // verde vácuo no nível do arquivo, que esta entrega já pegou duas vezes.
    expect(PARES.length).toBeGreaterThan(0);
  });

  for (const par of PARES) {
    it(`${par.tabela}.${par.coluna} aceita exatamente o que ${par.simbolo} (${par.arquivo}) declara`, () => {
      const noBanco = valoresDoCheck(par.tabela, par.coluna);
      expect(
        noBanco.length,
        `${par.tabela}.${par.coluna} não tem CHECK de conjunto — ou a coluna mudou, ou o par saiu da lista`,
      ).toBeGreaterThan(0);

      const noTs = literaisDoUnionType(par.arquivo, par.simbolo);
      expect(
        noBanco,
        `divergência de vocabulário — o compilador NÃO pega esta:\n` +
          `  banco aceita: ${noBanco.join(", ")}\n` +
          `  ${par.simbolo} (${par.arquivo}) declara: ${noTs.join(", ")}`,
      ).toEqual(noTs);
    });
  }
});
