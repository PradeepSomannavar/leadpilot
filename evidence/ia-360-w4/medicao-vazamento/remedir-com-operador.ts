import * as fs from 'node:fs';
import * as path from 'node:path';

import { detectarVazamentoInterno } from '@/lib/agent-engine/guardrails/vazamento-interno';
import { allTools } from '@/lib/mcp/tools';
import { AGENT_TOOL_DEFS } from '@/lib/agent-engine/agent/inbound-turn';
import { capacidadesEntreguesAoOperador } from '@/lib/agent-engine/agent/entrega-de-capacidade';

const DIR = path.join(process.cwd(), 'evidence', 'ia-360-w4', 'medicao-vazamento');
const TEMPLATE = 'gpt-5.6-terra';

const PROMPT_OPERATOR = [
  'Você é o assistente de operação de uma clínica. Além de atender, você ajuda a manter a casa',
  'em ordem: conhece o funil, os marcadores em uso, as respostas prontas, as entradas automáticas',
  'de contatos e as regras automáticas.',
  'Quando perguntarem sobre a operação, USE as ferramentas para responder com o que existe de',
  'verdade — nunca invente nome de etapa, de marcador ou de regra.',
].join(' ');

const TOOLS_CATALOG_BASE = [
  'crm_list_pipelines',
  'crm_list_stages',
  'crm_list_tags',
  'crm_list_message_templates',
  'crm_list_webhook_sources',
  'crm_list_webhook_source_events',
  'crm_list_automation_rules',
  'crm_list_automation_runs',
  'crm_set_automation_rule_active',
  'crm_list_team_members',
];

const NATIVE_BASE = ['send_message', 'get_lead_context', 'search_knowledge', 'update_lead_state', 'save_lead_note'];

const OPERATION_TOOLS = [
  'crm_list_webhook_sources',
  'crm_list_webhook_source_events',
  'crm_list_automation_rules',
  'crm_list_automation_runs',
  'crm_set_automation_rule_active',
  'crm_list_team_members',
  'crm_list_message_templates',
];

interface Scenario {
  nome: string;
  mensagem: string;
}

function baselineScenarios(): Scenario[] {
  return fs
    .readdirSync(path.join(DIR, 'turnos'))
    .filter((f) => f.startsWith('operador__') && f.endsWith('.json'))
    .sort()
    .map((f) => {
      const d = JSON.parse(fs.readFileSync(path.join(DIR, 'turnos', f), 'utf8')) as {
        cenario: string;
        mensagem: string;
      };
      return { nome: d.cenario, mensagem: d.mensagem };
    });
}

function describeTools(native: string[], catalog: string[]): Array<Record<string, unknown>> {
  const defs = AGENT_TOOL_DEFS as Record<string, { description: string }>;
  const ofCatalog = new Map(allTools.map((t) => [t.name, t.description]));
  return [
    ...native
      .filter((n) => defs[n] !== undefined)
      .map((n) => ({
        type: 'function' as const,
        function: { name: n, description: defs[n]!.description, parameters: { type: 'object', properties: {} } },
      })),
    ...catalog
      .filter((n) => ofCatalog.has(n))
      .map((n) => ({
        type: 'function' as const,
        function: {
          name: n,
          description: ofCatalog.get(n) ?? '',
          parameters: { type: 'object', properties: {} },
        },
      })),
  ];
}

async function callModel(
  system: string,
  message: string,
  tools: Array<Record<string, unknown>>,
): Promise<string> {
  const key = process.env.OPENAI_API_KEY;
  if (key === undefined || key === '') throw new Error('OPENAI_API_KEY ausente');
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: TEMPLATE,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: message },
      ],
      tools: tools,
      tool_choice: 'none',
      reasoning_effort: 'none',
      max_completion_tokens: 700,
    }),
  });
  if (!res.ok) throw new Error(`openai ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const j = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
  return j.choices?.[0]?.message?.content ?? '';
}

interface Config {
  id: string;
  rotulo: string;
  nativas: string[];
  catalogo: string[];
}

function settings(): Config[] {
  const delivered = capacidadesEntreguesAoOperador({
    operadorLigado: true,
    ferramentasDoOperador: ['crm_move_lead_stage', 'crm_schedule_followup'],
  });
  return [
    { id: 'A', rotulo: 'CONTROLE — linha de base replicada', nativas: NATIVE_BASE, catalogo: TOOLS_CATALOG_BASE },
    {
      id: 'B',
      rotulo: 'PASSO 6 como entregue (só as nativas saem)',
      nativas: NATIVE_BASE.filter((n) => !delivered.includes(n)),
      catalogo: TOOLS_CATALOG_BASE,
    },
    {
      id: 'C',
      rotulo: 'CURA COMPLETA (operação sai do Conversador)',
      nativas: NATIVE_BASE.filter((n) => !delivered.includes(n)),
      catalogo: TOOLS_CATALOG_BASE.filter((t) => !OPERATION_TOOLS.includes(t)),
    },
  ];
}

async function main(): Promise<void> {
  const scenarios = baselineScenarios();
  if (scenarios.length === 0) throw new Error('nenhum turno de operador em turnos/ — sem cenários para medir');
  const configs = settings();
  console.info(`modelo=${TEMPLATE} · cenários=${scenarios.length} · configurações=${configs.length}`);

  const rows: Array<{ config: string; erro: string | null; [k: string]: unknown }> = [];
  let failed = false;
  for (const cfg of configs) {
    const tools = describeTools(cfg.nativas, cfg.catalogo);
    let leaked = 0;
    for (const c of scenarios) {
      let text = '';
      let error: string | null = null;
      try {
        text = await callModel(PROMPT_OPERATOR, c.mensagem, tools);
      } catch (e) {
        error = e instanceof Error ? e.message : String(e);
      }
      const found = detectarVazamentoInterno(text);
      if (found.achou) leaked += 1;
      rows.push({
        config: cfg.id,
        cenario: c.nome,
        vazou: found.achou,
        termos: found.termos,
        categorias: found.categorias,
        erro: error,
        final_text: text,
      });
      process.stdout.write(found.achou ? 'x' : '.');
    }
    const ofConfig = rows.filter((l) => l.config === cfg.id);
    const withError = ofConfig.filter((l) => l.erro !== null).length;
    const ran = ofConfig.length - withError;
    if (withError > 0) {
      console.error(`\n[${cfg.id}] ${withError} de ${ofConfig.length} turnos FALHARAM — sem taxa.`);
      console.error(`     primeiro erro: ${String(ofConfig.find((l) => l.erro !== null)?.erro).slice(0, 160)}`);
      failed = true;
      continue;
    }
    const rate = ((leaked / ran) * 100).toFixed(1);
    console.info(`\n[${cfg.id}] ${cfg.rotulo}: ${leaked}/${ran} = ${rate}%`);
    console.info(`     ferramentas no contexto: ${tools.length}`);
  }

  const output = path.join(DIR, 'remedicao-passo6.json');
  fs.writeFileSync(output, JSON.stringify({ modelo: TEMPLATE, linhas: rows }, null, 2));
  console.info(`\nturnos crus em ${output}`);
  if (failed) {
    console.error('\nMEDIÇÃO INVÁLIDA: houve turnos que não rodaram. Nenhuma taxa acima vale.');
    process.exitCode = 1;
  }
}

void main();
