import { tool, type ToolSet } from "ai";
import pg from "pg";
import { z } from "zod";

import { loadPublishedAgentConfigById } from "@/lib/agent-engine/agent/agent-config";
import {
  AGENT_TOOL_DEFS,
  residentCalendarBlocks,
  CASES_SYSTEM_BLOCK,
  TRANSPARENCY_SYSTEM_BLOCK,
} from "@/lib/agent-engine/agent/inbound-turn";
import { composeSystemPrompt, loadOrgMemory, renderOrgMemory } from "@/lib/agent-engine/agent/org-memory";
import { loadPlaybook } from "@/lib/agent-engine/agent/playbook";
import { loadSkills, renderSkillIndex } from "@/lib/agent-engine/agent/skills";
import { BLOCKED_TOOL_IDS } from "@/lib/agent-engine/edge/crm/mcp-tools";
import { shapeToZodObject } from "@/lib/ai/runtime/tools";
import { allTools } from "@/lib/mcp/tools";
import { formatMeasurement, measurePrefix } from "./ops-count-prefix.leitura";

const Args = z.object({
  org: z.string().uuid(),
  agent: z.string().uuid(),
  dias: z.coerce.number().int().min(1).max(90).default(7),
});

function readArgs(argv: string[]): z.infer<typeof Args> {
  const option = (n: string) => {
    const i = argv.indexOf(`--${n}`);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  return Args.parse({ org: option("org"), agent: option("agent"), dias: option("dias") });
}

const SQL_PRODUCTION = `
  select purpose,
    count(*)::int as chamadas,
    round(avg(passos), 2)::float as passos,
    round(avg(entrada_do_primeiro_passo))::int as entrada_1o_passo,
    round(avg(input_tokens))::int as entrada_total,
    round(avg(chars_sistema))::int as chars_sistema,
    round(avg(chars_ferramentas))::int as chars_ferramentas,
    round(avg(chars_mensagens))::int as chars_mensagens,
    (percentile_cont(0.5) within group (order by chars_sistema))::int as mediana_chars_sistema,
    (percentile_cont(0.5) within group (order by chars_ferramentas))::int as mediana_chars_ferramentas,
    (count(*) filter (where partes_de_midia > 0))::int as com_midia,
    round(avg(entrada_do_primeiro_passo * chars_sistema::numeric
      / nullif(chars_sistema + chars_ferramentas + chars_mensagens, 0)) filter (where partes_de_midia = 0))::int as est_tok_sistema,
    round(avg(entrada_do_primeiro_passo * chars_ferramentas::numeric
      / nullif(chars_sistema + chars_ferramentas + chars_mensagens, 0)) filter (where partes_de_midia = 0))::int as est_tok_ferramentas,
    round(avg(entrada_do_primeiro_passo * chars_mensagens::numeric
      / nullif(chars_sistema + chars_ferramentas + chars_mensagens, 0)) filter (where partes_de_midia = 0))::int as est_tok_mensagens,
    count(distinct prefixo_hash)::int as prefixos_distintos
  from llm_calls
  where organization_id = $1 and agent_id = $2 and status = 'ok' and passos is not null
    and created_at > now() - make_interval(days => $3)
  group by purpose
  order by chamadas desc`;

interface ProductionRow {
  purpose: string;
  chamadas: number;
  passos: number | null;
  entrada_1o_passo: number | null;
  entrada_total: number | null;
  chars_sistema: number | null;
  chars_ferramentas: number | null;
  chars_mensagens: number | null;
  mediana_chars_sistema: number | null;
  mediana_chars_ferramentas: number | null;
  com_midia: number;
  est_tok_sistema: number | null;
  est_tok_ferramentas: number | null;
  est_tok_mensagens: number | null;
  prefixos_distintos: number;
}

function writeLocal(text: string): void {
  process.stdout.write(`${text}\n`);
}

async function main(): Promise<void> {
  const args = readArgs(process.argv.slice(2));
  const url = process.env.SUPABASE_DB_URL ?? "";
  if (url === "") {
    process.stderr.write("SUPABASE_DB_URL ausente — este script lê direto do Postgres.\n");
    process.exitCode = 2;
    return;
  }
  const pool = new pg.Pool({ connectionString: url, max: 2, options: "-c default_transaction_read_only=on" });
  try {
    const cfg = await loadPublishedAgentConfigById(pool, args.org, args.agent);
    if (cfg === null) {
      process.stderr.write("agente sem versão publicada nesta organização.\n");
      process.exitCode = 1;
      return;
    }

    const { rows: production } = await pool.query<ProductionRow>(SQL_PRODUCTION, [args.org, args.agent, args.dias]);
    writeLocal(`PRODUÇÃO (llm_calls, últimos ${args.dias} dias, chamadas ok com medição)`);
    if (production.length === 0) writeLocal("  nenhuma chamada medida ainda");
    for (const p of production) writeLocal(`  ${JSON.stringify(p)}`);
    writeLocal("");

    const [playbook, orgMemory, skills] = await Promise.all([
      loadPlaybook(pool, args.org, { agentLayer: cfg.systemPrompt }),
      loadOrgMemory(pool, args.org),
      loadSkills(pool, args.org),
    ]);
    const memory = renderOrgMemory(orgMemory);
    const index = renderSkillIndex(skills);
    const calendar = residentCalendarBlocks(cfg.toolIds);
    const blocks: Array<[string, string]> = [
      ["playbook (plataforma + agente)", playbook.prompt],
      ["memória da organização", memory],
      ["índice de skills", index],
      ["transparência", TRANSPARENCY_SYSTEM_BLOCK],
      ...(cfg.casesEnabled ? [["casos", CASES_SYSTEM_BLOCK] as [string, string]] : []),
      ...calendar.map((b, i): [string, string] => [`agenda ${i + 1}`, b]),
    ];



    const defsOfAgent: Readonly<Record<string, { description: string; inputSchema: z.ZodTypeAny }>> =
      AGENT_TOOL_DEFS;
    const tools: ToolSet = {};
    for (const [nameLocal, def] of Object.entries(defsOfAgent)) {
      tools[nameLocal] = tool({ description: def.description, inputSchema: def.inputSchema });
    }
    for (const def of allTools) {
      if (!cfg.toolIds.includes(def.name) || BLOCKED_TOOL_IDS.has(def.name)) continue;
      tools[def.name] = tool({
        description: def.description,
        inputSchema: shapeToZodObject(def.inputSchema as Record<string, z.ZodTypeAny>),
      });
    }


    const knobOfSchema = process.env.LLM_TOOL_SCHEMA_SEM_PADRAO?.trim();
    const measurement = await measurePrefix({
      blocos: blocks,
      ferramentas: tools,
      esquemaSemPadrao: knobOfSchema ? knobOfSchema === "on" : undefined,
    });
    writeLocal(formatMeasurement(measurement));
    writeLocal("");



    const reconstructed = [
      composeSystemPrompt({ playbookPrompt: playbook.prompt, orgMemoryBlock: memory, skillIndex: index }),
      TRANSPARENCY_SYSTEM_BLOCK,
      ...(cfg.casesEnabled ? [CASES_SYSTEM_BLOCK] : []),
      ...calendar,
    ].join("\n\n").length;
    const turn = production.find((p) => p.purpose === "agent_turn");
    writeLocal("COMPARAÇÃO COM A PRODUÇÃO (agent_turn, mediana)");
    writeLocal(`  sistema:     reconstruído ${reconstructed} chars, produção ${turn?.mediana_chars_sistema ?? "sem dado"}` +
      (turn?.mediana_chars_sistema != null ? `, diferença ${turn.mediana_chars_sistema - reconstructed}` : ""));
    writeLocal(`  ferramentas: candidatas ${measurement.totalFerramentas.chars} chars, produção ${turn?.mediana_chars_ferramentas ?? "sem dado"}` +
      (turn?.mediana_chars_ferramentas != null ? `, diferença ${turn.mediana_chars_ferramentas - measurement.totalFerramentas.chars}` : ""));
  } finally {
    await pool.end();
  }
}

main().catch((err: unknown) => {
  process.stderr.write(`ops:count-prefix falhou: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exitCode = 1;
});
