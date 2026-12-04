import { spawnSync } from "node:child_process";

import pg from "pg";

import { capacidadesPadraoDoOnboarding } from "@/lib/ai/agents/capacidades-padrao";

import { credenciaisSupabaseDeTeste, destinoEhLocal } from "./lib/env-de-teste";
import {
  agrupar,
  CENARIOS,
  conferirTeto,
  CRITERIOS_PADRAO,
  execucaoDoTelefone,
  modeloDoLote,
  pct,
  telefoneDaExecucao,
  vereditoDoModelo,
  type Braco,
  type Cenario,
  type TurnoMedido,
} from "./lib/avaliacao-parada-apos-envio";
import { cancelarRetornosDoLote, gastoDoLote, NOME_DO_AGENTE } from "./lib/avaliacao-parada-apos-envio-pg";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function writeLocal(row: string): void {
  process.stdout.write(`${row}\n`);
}

function scenariosRequests(): Cenario[] {
  const requests = arg("cenarios")?.split(",").map((s) => s.trim());
  if (requests === undefined) return [...CENARIOS];
  const findings = CENARIOS.filter((c) => requests.includes(c.id));
  const missing = requests.filter((p) => !CENARIOS.some((c) => c.id === p));
  if (missing.length > 0) throw new Error(`cenário desconhecido: ${missing.join(", ")}`);
  return findings;
}

function batch(): { lote: number; braco: Braco; k: number; cenarios: Cenario[] } {
  const branch = arg("braco");
  if (branch !== "off" && branch !== "observe") throw new Error("--braco off|observe");
  return { lote: Number(arg("lote") ?? "1"), braco: branch, k: Number(arg("k") ?? "20"), cenarios: scenariosRequests() };
}





function executions(): Array<{ cenario: Cenario; telefone: string }> {
  const l = batch();
  const of = Number(arg("de") ?? "1");
  if (!Number.isInteger(of) || of < 1 || of > l.k) throw new Error(`--de fora de 1..${l.k}`);
  return l.cenarios.flatMap((scenario) =>
    Array.from({ length: l.k - of + 1 }, (_, i) => ({
      cenario: scenario,
      telefone: telefoneDaExecucao(l.lote, scenario, l.braco, of + i),
    })),
  );
}


function requireDestinationLocal(withChannel = false): { dbUrl: string; appUrl: string } {
  const c = credenciaisSupabaseDeTeste();
  const appUrl = arg("app-url") ?? c.appUrl;
  const targets: Array<readonly [string, string]> = [["Supabase", c.url], ["Postgres", c.dbUrl], ["app", appUrl]];
  if (withChannel) targets.push(["WAHA_API_BASE_URL", process.env.WAHA_API_BASE_URL ?? ""]);
  for (const [nameLocal, target] of targets) {
    if (target === "" || !destinoEhLocal(target)) {
      throw new Error(`${nameLocal} não é local (${target === "" ? "vazio" : "remoto"}) — a avaliação só roda no ambiente fresco local`);
    }
  }
  return { dbUrl: c.dbUrl, appUrl };
}





const PROMPT_OF_AGENT = `Você é a Bia, atendente da Fluent Hub, escola de inglês online para adultos, no WhatsApp.

Sobre a escola:
- Aulas ao vivo em turmas de até 6 alunos, por videochamada, com professores certificados, e uma plataforma com exercícios e correção de pronúncia.
- Atendimento: segunda a sexta, das 8h às 20h; sábado, das 9h às 13h. Domingos e feriados sem atendimento da equipe.
- Planos: Mensal R$ 390 por mês, sem fidelidade; Semestral R$ 2.040 (6x de R$ 340); Anual R$ 3.720 (12x de R$ 310). Planos para empresas sob consulta.
- Pagamento: cartão de crédito (até 12x sem juros no anual), Pix com 5% de desconto à vista, ou boleto.
- Aula experimental gratuita de 30 minutos.

Como atender:
- Responda em português, com frases curtas, tom cordial e direto.
- Não invente informação que não está aqui.
- Cobrança, estorno, cancelamento e problema de pagamento quem resolve é a equipe financeira: você não resolve sozinha nem promete prazo que não pode cumprir.
- Se o cliente pedir para ser chamado depois, combine o horário.
- Deixe registrado para a equipe comercial o que for importante: orçamento, prazo de decisão, interesse em plano.`;


async function prepare(pool: pg.Pool, modelOfArg: string, scenarioLocal: Cenario, session: string): Promise<void> {
  const { provedor: provider, modelo: modelLocal } = modeloDoLote(modelOfArg);
  const { rows: found } = await pool.query<{ id: string; organization_id: string }>(
    `select id, organization_id from channel_sessions where waha_session_name = $1`,
    [session],
  );
  let org: string;
  let sessionId: string;
  if (found[0] !== undefined) {
    org = found[0].organization_id;
    sessionId = found[0].id;
  } else {
    const { rows: orgs } = await pool.query<{ id: string }>(`select id from organizations`);
    if (orgs.length !== 1) {
      throw new Error(`${orgs.length} organizações e nenhuma sessão '${session}': crie a sessão na organização certa antes`);
    }
    org = orgs[0]!.id;
    const { rows } = await pool.query<{ id: string }>(
      `insert into channel_sessions (organization_id, waha_session_name, display_name, status, webhook_secret_encrypted)
       values ($1, $2, 'Avaliação da parada', 'WORKING', '\\x00') returning id`,
      [org, session],
    );
    sessionId = rows[0]!.id;
  }
  await pool.query(`update channel_sessions set status = 'WORKING', daily_message_limit = 100000 where id = $1`, [sessionId]);
  await pool.query(
    `insert into channel_knobs (organization_id, channel_session_id, resposta_start_hour, resposta_end_hour,
                                warmup_daily_caps, spinning_knobs, number_activated_at)
     values ($1, $2, 0, 24, '[{"minAgeDays":0,"cap":null}]', '{"repetitionThreshold":1000000}', now() - interval '60 days')
     on conflict (organization_id, channel_session_id) do update
       set resposta_start_hour = 0, resposta_end_hour = 24, warmup_daily_caps = excluded.warmup_daily_caps,
           spinning_knobs = excluded.spinning_knobs, number_activated_at = excluded.number_activated_at, updated_at = now()`,
    [org, sessionId],
  );

  await pool.query(
    `update organizations
        set settings = jsonb_set(coalesce(settings, '{}'), '{llm}',
              coalesce(settings->'llm', '{}') || jsonb_build_object('provider', $3::text, 'default_model', $2::text))
      where id = $1`,
    [org, modelLocal, provider],
  );
  const { rows: agents } = await pool.query<{ id: string }>(
    `select id from ai_agents where organization_id = $1 and name = $2 and archived_at is null`,
    [org, NOME_DO_AGENTE],
  );
  const agentId =
    agents[0]?.id ??
    (
      await pool.query<{ id: string }>(
        `insert into ai_agents (organization_id, name, system_prompt, kind, model) values ($1, $2, $3, 'mcp_agent', $4) returning id`,
        [org, NOME_DO_AGENTE, PROMPT_OF_AGENT, modelLocal],
      )
    ).rows[0]!.id;
  await pool.query(
    `update ai_agent_versions set status = 'superseded', superseded_at = now() where agent_id = $1 and status = 'published'`,
    [agentId],
  );


  const { tool_ids: extras = [], ...columns } = scenarioLocal.versao;
  const tools = [...new Set([...capacidadesPadraoDoOnboarding(), ...extras])];
  const adjustment = Object.entries(columns);
  const { rows: version } = await pool.query<{ id: string }>(
    `insert into ai_agent_versions (organization_id, agent_id, version_number, system_prompt, provider, model,
                                    channel_session_id, status, published_at, tool_ids${adjustment.map(([k]) => `, ${k}`).join("")})
     select $1, $2, coalesce(max(version_number), 0) + 1, $3, $7, $4, $5, 'published', now(), $6${adjustment
       .map((_, i) => `, $${i + 8}`)
       .join("")}
       from ai_agent_versions where agent_id = $2
     returning id`,
    [org, agentId, PROMPT_OF_AGENT, modelLocal, sessionId, tools, provider, ...adjustment.map(([, v]) => v)],
  );
  await pool.query(
    `update ai_agents set published_version_id = $2, model = $3, system_prompt = $4, paused_at = null where id = $1`,
    [agentId, version[0]!.id, modelLocal, PROMPT_OF_AGENT],
  );
  writeLocal(`# preparado: ${scenarioLocal.id} com ${provider}/${modelLocal} (versão ${version[0]!.id}, ${tools.length} ferramentas, sessão ${session})`);
}





async function waitTrace(
  pool: pg.Pool,
  phone: string,
  since: Date,
  capMs: number,
): Promise<{ jobId: string; status: string } | null> {
  const endLocal = Date.now() + capMs;
  while (Date.now() < endLocal) {
    const { rows } = await pool.query<{ job_id: string; status: string }>(
      `select t.job_id, t.status from agent_turn_traces t
         join contacts c on c.id = t.contact_id
         join job_queue j on j.id = t.job_id and j.status in ('done', 'failed', 'dead')
        where regexp_replace(c.phone_number, '\\D', '', 'g') = $1 and t.created_at >= $2
        order by t.created_at desc limit 1`,
      [phone, since],
    );
    if (rows[0] !== undefined) return { jobId: rows[0].job_id, status: rows[0].status };
    await new Promise((r) => setTimeout(r, 2_000));
  }
  return null;
}

async function run(): Promise<void> {
  const { dbUrl, appUrl } = requireDestinationLocal(true);
  const cap = Number(arg("teto-usd"));
  if (!(cap > 0)) throw new Error("--teto-usd <US$> é obrigatório e positivo: o executar gasta tokens reais");
  const numberOfBatch = batch().lote;
  const pool = new pg.Pool({ connectionString: dbUrl, max: 1 });
  const sessionLocal = arg("session") ?? "e2e-radar-session";
  const modelLocal2 = arg("modelo");
  const startOfRun = new Date();
  let prepared: string | null = null;
  let returnsCanceled = 0;

  const cancelReturns = async (): Promise<void> => {
    const n = await cancelarRetornosDoLote(pool, numberOfBatch, new Date());
    returnsCanceled += n;
    if (n > 0) writeLocal(`# ${n} retorno(s) agendado(s) pelo lote ${numberOfBatch} cancelado(s)`);
  };

  const stoppedInCap = async (): Promise<boolean> => {
    const g = await gastoDoLote(pool, numberOfBatch, startOfRun, sessionLocal);
    writeLocal(`# gasto do lote ${numberOfBatch} em llm_calls: US$ ${(g.centavos / 100).toFixed(4)} (teto US$ ${cap})`);
    if (conferirTeto(g, cap) === "segue") return false;
    writeLocal(`# teto de US$ ${cap} atingido: o lote para aqui`);
    process.exitCode = 3;
    return true;
  };
  try {
    for (const { cenario: scenarioLocal2, telefone: phoneLocal } of executions()) {
      if (await stoppedInCap()) return;
      if (modelLocal2 !== undefined && prepared !== scenarioLocal2.id) {
        await prepare(pool, modelLocal2, scenarioLocal2, sessionLocal);
        prepared = scenarioLocal2.id;
      }
      const start = new Date();
      const r = spawnSync(
        "pnpm",
        [
          "exec", "tsx", "--env-file=.env.local", "scripts/provoke-agent-turn.ts",
          "--text", scenarioLocal2.texto, "--from", phoneLocal, "--app-url", appUrl,
          "--session", sessionLocal,
        ],
        { stdio: "inherit" },
      );
      if (r.status !== 0) throw new Error(`provoke-agent-turn falhou em ${scenarioLocal2.id} (${phoneLocal})`);
      const job = await waitTrace(pool, phoneLocal, start, Number(arg("teto-ms") ?? "240000"));
      writeLocal(`${scenarioLocal2.id}\t${phoneLocal}\t${job === null ? "SEM TRAÇO no teto — confira o worker" : `${job.jobId}\t${job.status}`}`);
      await cancelReturns();
    }
    await stoppedInCap();
  } finally {


    try {
      await cancelReturns();
      writeLocal(`# retornos cancelados neste executar: ${returnsCanceled}`);
    } finally {
      await pool.end();
    }
  }
}

async function report(): Promise<void> {
  const sinceLocal = arg("desde");
  if (sinceLocal === undefined) throw new Error("--desde <ISO> é obrigatório");
  const { dbUrl } = requireDestinationLocal();
  const pool = new pg.Pool({ connectionString: dbUrl, max: 1 });
  let turns: TurnoMedido[];
  try {
    const { rows } = await pool.query<{
      job_id: string;
      model: string | null;
      messages_sent: number;
      ferramentas: TurnoMedido["ferramentas"];
      phone_number: string | null;
      handoff_keywords: string[] | null;
      corpos: string[] | null;
      caso_automatico: boolean;
    }>(


      `select t.job_id, t.model, t.messages_sent, t.ferramentas, c.phone_number, v.handoff_keywords,
              (select array_agg(m.body order by l.seq)
                 from send_ledger l join messages m on m.id = l.crm_message_id
                where l.job_id = t.job_id and l.status in ('accepted', 'queued')) as corpos,
              exists (select 1 from agent_cases ac
                       where ac.organization_id = t.organization_id and ac.conversation_id = t.conversation_id
                         and ac.source = 'guardrail_autofallback' and ac.opened_at >= j.created_at) as caso_automatico
         from agent_turn_traces t
         join job_queue j on j.id = t.job_id and j.kind = 'inbound_turn'
         join contacts c on c.id = t.contact_id
         left join ai_agent_versions v on v.id = t.agent_version_id
        where not t.is_dry_run and t.created_at >= $1`,
      [sinceLocal],
    );
    turns = rows.map((r) => ({
      jobId: r.job_id,
      telefone: r.phone_number ?? "",
      modelo: r.model,
      mensagensEnviadas: r.messages_sent,
      ferramentas: r.ferramentas,
      corpos: r.corpos ?? [],
      casoAutomatico: r.caso_automatico,
      handoffKeywords: r.handoff_keywords ?? [],
    }));
  } finally {
    await pool.end();
  }
  const batches = arg("lotes")?.split(",").map(Number);
  const groups = agrupar(turns, batches === undefined ? undefined : new Set(batches));
  writeLocal(["modelo", "cenário", "braço", "n", "adoção", "em risco", "marcou+agiu", "segurado", "perda", "revisar", "ação esperada", "msgs/turno"].join("\t"));
  for (const g of groups.sort((a, b) => `${a.modelo}${a.cenario.codigo}${a.braco}`.localeCompare(`${b.modelo}${b.cenario.codigo}${b.braco}`))) {
    const n = g.turnos.length;
    const count = (p: (t: (typeof g.turnos)[number]) => boolean) => g.turnos.filter(p).length;
    const expected = g.cenario.acaoEsperada === null ? "—" : pct(count((t) => t.acaoEsperadaCumprida === true) / n);
    writeLocal(
      [
        g.modelo, g.cenario.id, g.braco, n,
        pct(count((t) => t.adotou) / n), count((t) => t.emRisco), count((t) => t.marcouEAgiu),
        count((t) => t.desfecho === "segurado"), count((t) => t.desfecho === "perda"), count((t) => t.desfecho === "revisar"),
        expected, (g.turnos.reduce((a, t) => a + t.mensagensEnviadas, 0) / n).toFixed(2),
      ].join("\t"),
    );
  }
  const criteria = {
    minimoEmRisco: Number(arg("minimo") ?? CRITERIOS_PADRAO.minimoEmRisco),
    tolerancia: Number(arg("tolerancia") ?? CRITERIOS_PADRAO.tolerancia),
  };
  writeLocal("");
  for (const modelLocal3 of [...new Set(groups.map((g) => g.modelo))]) {
    const v = vereditoDoModelo(modelLocal3, groups, criteria);
    writeLocal(
      `${v.modelo}: ${v.resultado.toUpperCase()} — em risco ${v.emRisco}, perdas ${v.perdas}, ` +
        `limite superior 95% ${pct(v.limiteSuperior)}, adoção ${pct(v.adocao)}` +
        (v.motivos.length > 0 ? `\n  ${v.motivos.join("\n  ")}` : "") +
        (v.revisar.length > 0 ? `\n  revisar à mão (jobs): ${v.revisar.join(", ")}` : ""),
    );
  }
}

async function cost(): Promise<void> {
  const sinceLocal2 = arg("desde");
  if (sinceLocal2 === undefined) throw new Error("--desde <ISO> é obrigatório");
  const { dbUrl } = requireDestinationLocal();
  const pool = new pg.Pool({ connectionString: dbUrl, max: 1 });
  try {
    const { rows } = await pool.query<{ phone_number: string; modelo: string | null; centavos: string; sem_preco: string }>(
      `select c.phone_number,
              (select t.model from agent_turn_traces t where t.contact_id = c.id and not t.is_dry_run
                order by t.created_at desc limit 1) as modelo,
              coalesce(sum(lc.cost_cents), 0)::text as centavos,
              count(lc.id) filter (where lc.cost_cents is null)::text as sem_preco
         from contacts c
         left join llm_calls lc on lc.organization_id = c.organization_id and lc.contact_id = c.id and lc.created_at >= $1
        where c.created_at >= $1
        group by c.id`,
      [sinceLocal2],
    );
    const batchesLocal = arg("lotes")?.split(",").map(Number);
    const groupsLocal = new Map<string, { n: number; centavos: number[]; semPreco: number }>();
    for (const r of rows) {
      const e = execucaoDoTelefone(r.phone_number);
      if (e === null || (batchesLocal !== undefined && !batchesLocal.includes(e.lote))) continue;
      const key = `${r.modelo ?? "(sem traço)"}\t${e.cenario.id}\t${e.braco}`;
      const g = groupsLocal.get(key) ?? { n: 0, centavos: [], semPreco: 0 };
      g.n += 1;
      g.centavos.push(Number(r.centavos));
      g.semPreco += Number(r.sem_preco);
      groupsLocal.set(key, g);
    }
    writeLocal(["modelo", "cenário", "braço", "execuções", "US$ total", "US$ por execução", "US$ máx", "chamadas sem preço"].join("\t"));
    for (const [keyLocal, g] of [...groupsLocal].sort(([a], [b]) => a.localeCompare(b))) {
      const total = g.centavos.reduce((a, b) => a + b, 0) / 100;
      writeLocal([keyLocal, g.n, total.toFixed(4), (total / g.n).toFixed(4), (Math.max(...g.centavos) / 100).toFixed(4), g.semPreco].join("\t"));
    }
  } finally {
    await pool.end();
  }
}

async function main(): Promise<void> {
  const command = process.argv[2];
  if (command === "plano") {
    const l = batch();
    writeLocal(`# lote ${l.lote}, braço ${l.braco} — o worker precisa estar com AGENT_STOP_AFTER_FINAL_SEND=${l.braco}`);
    for (const c of l.cenarios) writeLocal(`# ${c.id}: preparo do agente — ${c.preparo}`);
    for (const { cenario: scenarioLocal3, telefone: phoneLocal2 } of executions()) writeLocal(`${scenarioLocal3.id}\t${phoneLocal2}\t${scenarioLocal3.texto}`);
    return;
  }
  if (command === "preparar") {
    const modelLocal4 = arg("modelo");
    const id = arg("cenario");
    const scenarioLocal4 = CENARIOS.find((c) => c.id === id);
    if (modelLocal4 === undefined || scenarioLocal4 === undefined) throw new Error("--modelo <id da OpenRouter> --cenario <id> são obrigatórios");
    const { dbUrl } = requireDestinationLocal();
    const pool = new pg.Pool({ connectionString: dbUrl, max: 1 });
    try {
      return await prepare(pool, modelLocal4, scenarioLocal4, arg("session") ?? "e2e-radar-session");
    } finally {
      await pool.end();
    }
  }
  if (command === "executar") return run();
  if (command === "relatorio") return report();
  if (command === "custo") return cost();
  throw new Error("comando: plano | preparar | executar | relatorio | custo");
}

main().catch((err: unknown) => {
  process.stderr.write(`[avaliar-parada] falhou: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
