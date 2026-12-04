



import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  campanhaWhatsappSchema,
  normalizarParaMatch,
  parseCampanhas,
  type CampanhaWhatsapp,
} from "../../lib/ai/elegibilidade/campanha";
import {
  decidirElegibilidade,
  lerModoDoGate,
  montarEstadoDeElegibilidade,
  type DecisaoDeElegibilidade,
} from "../../lib/ai/elegibilidade/gate";
import { lerModoDeAcessoDaIa } from "../../lib/ai/elegibilidade/pre-go-live";
import { CHAVE_DA_IA_COM_DONO } from "../../lib/ai/elegibilidade/ia-com-dono";
import { STATUS_OPERANTE } from "../../lib/organizacao/operante";

// Tipos

export type Status = "PASS" | "WARN" | "FAIL" | "INFO";
export interface Resultado {
  status: Status;
  detalhe: string;
  linhas?: string[];
}


export interface ConsultaPg {
  query: (
    text: string,
    params?: unknown[],
  ) => Promise<{ rows: Array<Record<string, unknown>> }>;
}

export interface CtxAtivacao {
  pool: ConsultaPg;
  organizationId: string;
  channelSessionId: string;
  channelMetadata: Record<string, unknown>;

  raiz: string;
  ttlMs: number;
  alvoModo: ModoDaEscrita;
  rollback: boolean;
  opcoes: {
    permitirSemAgente: boolean;
    campanhasPerigosasOk: boolean;
    tamAmostra: number;
  };
}


export type ModoDaEscrita = "allowlist" | "open";


export function metadataComGate(
  metadata: Record<string, unknown> | null | undefined,
  targetMode: ModoDaEscrita,
): Record<string, unknown> {
  return { ...(metadata ?? {}), ai_gate: targetMode, ai_gate_mode: targetMode };
}


function pairOfGate(metadata: Record<string, unknown>): {
  ai_gate: unknown;
  ai_gate_mode: unknown;
} {
  return { ai_gate: metadata.ai_gate, ai_gate_mode: metadata.ai_gate_mode };
}



export const TOKENS_GENERICOS = new Set([
  "oi", "ola", "opa", "hey", "bom", "boa", "dia", "tarde", "noite", "tudo", "bem",
  "obrigado", "obrigada", "quero", "gostaria", "saber", "mais", "informacao",
  "informacoes", "info", "duvida", "duvidas", "ajuda", "orcamento", "orcamentos",
  "preco", "precos", "valor", "valores", "quanto", "custa", "custo", "interesse",
  "interessado", "interessada", "contratar", "comprar", "atendimento", "falar",
  "contato", "e", "de", "do", "da", "um", "uma", "para", "pra", "por", "favor",
  "me", "chama", "voces", "voce", "sobre",
]);





export function campanhaPerigosa(c: CampanhaWhatsapp): string | null {
  campanhaWhatsappSchema.parse(c);
  const v = normalizarParaMatch(c.match.valor);
  const words = v.split(" ").filter(Boolean);
  if (c.match.tipo === "contains") {
    if (v.length < 15) return `match 'contains' com frase de ${v.length} chars — casa conversa comum`;
    if (words.length < 3) return `match 'contains' com só ${words.length} palavra(s)`;
    if (words.every((p) => TOKENS_GENERICOS.has(p))) return `todas as palavras da frase são genéricas ("${v}")`;
    return null;
  }
  if (v.length < 12) return `match 'starts_with' com prefixo de ${v.length} chars`;
  if (words.length < 2) return `match 'starts_with' com uma palavra só`;
  return null;
}

// Helpers

function state(
  r: Record<string, unknown>,
  pair: { ai_gate: unknown; ai_gate_mode: unknown },
  ttlMs: number,
  now: Date,
) {
  return montarEstadoDeElegibilidade({

    orgStatus: STATUS_OPERANTE,
    aiGate: pair.ai_gate,
    aiGateMode: pair.ai_gate_mode,
    forceHuman: r.force_human,

    aiOptOut: r.ai_opt_out === true,
    assigneeKind: (r.assignee_kind as string | null) ?? null,


    metadataDaConversa: { [CHAVE_DA_IA_COM_DONO]: r.ai_com_dono === true },
    botSilencedUntil: r.bot_silenced_until as string | null,
    aiAuthorizedAt: r.ai_authorized_at as string | null,
    agora: now,
    ttlMs,
  });
}


function pairAfterOfApply(ctx: CtxAtivacao): { ai_gate: unknown; ai_gate_mode: unknown } {
  return pairOfGate(metadataComGate(ctx.channelMetadata, ctx.alvoModo));
}


function rowSimulated(aiAuthorizedAt: string | null): Record<string, unknown> {
  return {
    force_human: false,
    ai_opt_out: false,
    assignee_kind: "ai",
    bot_silenced_until: null,
    ai_authorized_at: aiAuthorizedAt,
  };
}


function isOutsideFromList(decision: DecisaoDeElegibilidade): boolean {
  return decision.motivo === "fora_da_lista_de_teste";
}

function readSource(root: string, file: string): string | null {
  try {
    return readFileSync(resolve(root, file), "utf-8");
  } catch {
    return null;
  }
}

// Preflights

export async function checkSchema0203(ctx: CtxAtivacao): Promise<Resultado> {
  const { rows } = await ctx.pool.query(
    `select column_name, data_type, is_nullable, column_default
       from information_schema.columns
      where table_schema = 'public' and table_name = 'contacts'
        and column_name in ('ai_authorized_at','ai_authorized_reason')
      order by column_name`,
  );
  const names = rows.map((r) => r.column_name);
  if (!names.includes("ai_authorized_at") || !names.includes("ai_authorized_reason")) {
    return {
      status: "FAIL",
      detalhe:
        "colunas ausentes — a migration 0203 não foi aplicada nesta instalação. " +
        "Aplique o supabase/baseline.sql (o `update.sh` do kit) ANTES de ligar o gate.",
      linhas: [`encontradas: ${names.join(", ") || "(nenhuma)"}`],
    };
  }
  const at = rows.find((r) => r.column_name === "ai_authorized_at")!;
  const rz = rows.find((r) => r.column_name === "ai_authorized_reason")!;
  const issues: string[] = [];
  if (at.data_type !== "timestamp with time zone") issues.push(`ai_authorized_at é ${at.data_type as string}, esperado timestamptz`);
  if (at.is_nullable !== "YES") issues.push("ai_authorized_at NOT NULL — a migration certa cria a coluna anulável");
  if (at.column_default !== null) issues.push(`ai_authorized_at tem default (${at.column_default as string}) — não deveria`);
  if (rz.is_nullable !== "YES") issues.push("ai_authorized_reason NOT NULL — deveria ser anulável");
  if (issues.length > 0) return { status: "FAIL", detalhe: "colunas existem mas com forma errada", linhas: issues };
  return { status: "PASS", detalhe: "ai_authorized_at + ai_authorized_reason presentes, anuláveis, sem default/constraint" };
}

export async function checkQueryElegibilidade(ctx: CtxAtivacao): Promise<Resultado> {
  const rowsLocal: string[] = [];
  try {
    const { rows } = await ctx.pool.query(
      `select cs.metadata->>'ai_gate' as ai_gate, cs.metadata->>'ai_gate_mode' as ai_gate_mode,
              ct.force_human, cv.assignee_kind,
              cv.bot_silenced_until, ct.ai_authorized_at
         from conversations cv
         join contacts ct on ct.id = cv.contact_id and ct.organization_id = cv.organization_id
         join channel_sessions cs on cs.id = cv.channel_session_id and cs.organization_id = cv.organization_id
        where cv.organization_id = $1 and cv.id = $2`,
      [ctx.organizationId, "00000000-0000-4000-8000-000000000000"],
    );
    rowsLocal.push(`query base (consulta-pg.ts) resolveu — ${rows.length} linha(s) para o id de teste`);
  } catch (e) {
    return {
      status: "FAIL",
      detalhe: "a query base da elegibilidade não roda neste schema",
      linhas: [e instanceof Error ? e.message : String(e)],
    };
  }
  const { rows: real } = await ctx.pool.query(
    `select cv.id, cs.metadata->>'ai_gate' as ai_gate, cs.metadata->>'ai_gate_mode' as ai_gate_mode,
            ct.force_human, cv.assignee_kind, (cv.metadata->'ai_com_dono') = 'true'::jsonb as ai_com_dono,
            cv.bot_silenced_until, ct.ai_authorized_at
       from conversations cv
       join contacts ct on ct.id = cv.contact_id and ct.organization_id = cv.organization_id
       join channel_sessions cs on cs.id = cv.channel_session_id and cs.organization_id = cv.organization_id
      where cv.organization_id = $1 and cv.channel_session_id = $2 and cv.is_group = false
      order by cv.last_message_at desc nulls last
      limit 1`,
    [ctx.organizationId, ctx.channelSessionId],
  );
  if (real[0]) {
    const nowLocal = new Date();
    // "HOJE" é o jsonb como ele ESTÁ no banco — inclusive o marcador de teste,
    // que é justamente o que decide entre a lista do canal e a autorização por …
    const today = decidirElegibilidade(state(real[0], pairOfGate(real[0]), ctx.ttlMs, nowLocal));
    const withGate = decidirElegibilidade(state(real[0], pairAfterOfApply(ctx), ctx.ttlMs, nowLocal));
    rowsLocal.push(
      `conversa real ${real[0].id as string}: hoje → ${today.permite ? "responde" : "não responde"} (${today.motivo}); ` +
        `com allowlist → ${withGate.permite ? "responde" : "não responde"} (${withGate.motivo})`,
      `  marcador do canal (leitura do motor): ai_gate_mode = ${JSON.stringify(real[0].ai_gate_mode ?? null)} → ` +
        `${lerModoDeAcessoDaIa({ ai_gate: real[0].ai_gate, ai_gate_mode: real[0].ai_gate_mode })}` +
        (isOutsideFromList(today) ? " (a lista de testadores está acima da autorização por origem)" : ""),
    );
  } else {
    rowsLocal.push("nenhuma conversa neste canal para exercitar a regra com dado real");
  }
  return { status: "PASS", detalhe: "a leitura de elegibilidade funciona", linhas: rowsLocal };
}

export async function checkAgentePublicado(ctx: CtxAtivacao): Promise<Resultado> {
  const { rows } = await ctx.pool.query(
    `select
       exists(select 1 from ai_agents a
                join ai_agent_versions v on v.id = a.published_version_id
               where a.organization_id = $1 and a.archived_at is null
                 and v.status = 'published' and v.channel_session_id = $2) as tem_agente,
       exists(select 1 from ai_routers r
               where r.organization_id = $1 and r.is_active and r.channel_session_id = $2
                 and (r.fallback_agent_id is not null
                      or exists(select 1 from ai_router_members m where m.router_id = r.id))) as tem_roteador,
       exists(select 1 from ai_agents a
               where a.organization_id = $1 and a.is_active and a.archived_at is null) as tem_agente_legado`,
    [ctx.organizationId, ctx.channelSessionId],
  );
  const { tem_agente: has_agent, tem_roteador: has_router, tem_agente_legado: has_agent_legacy } = rows[0] as Record<string, boolean>;
  if (has_agent || has_router) {
    return {
      status: "PASS",
      detalhe: `caminho do agent-engine ativo (agente publicado: ${has_agent}, roteador: ${has_router})`,
    };
  }
  const rowsLocal2 = [
    "nenhuma versão de agente publicada nem roteador ativo para este canal.",
    has_agent_legacy
      ? "há agente com `is_active` (caminho legado do ai-response-worker) — que também respeita o gate."
      : "não há agente algum configurado — ligar o gate não tem efeito visível até publicar um.",
  ];
  if (ctx.opcoes.permitirSemAgente) {
    return { status: "WARN", detalhe: "sem agente publicado — seguindo por --permitir-sem-agente", linhas: rowsLocal2 };
  }
  return {
    status: "FAIL",
    detalhe: "sem agente publicado no canal. Publique um antes, ou passe --permitir-sem-agente.",
    linhas: rowsLocal2,
  };
}

const PATHS_WITH_GATE: Array<[string, string]> = [
  ["lib/agent-engine/edge/crm/drain.ts", "decidirElegibilidadeDaConversa"],
  ["lib/agent-engine/agent/inbound-turn.ts", "decidirElegibilidadeDaConversa"],
  ["workers/ai-response-worker.ts", "decidirElegibilidadeDaConversaViaSupabase"],
  ["lib/followup/enviar-texto-fixo.ts", "decidirElegibilidadeDaConversaViaSupabase"],
  ["lib/ai/runtime/agent.ts", "decidirElegibilidadeDaConversaViaSupabase"],
  ["lib/ai/handoff/orchestrator.ts", "decidirElegibilidadeDaConversaViaSupabase"],
  ["workers/ai-sentiment-worker.ts", "decidirElegibilidadeDaConversaViaSupabase"],
  ["lib/followup/silence-sweep.ts", "ai_gate"],
];

export async function checkCoberturaDosCaminhos(ctx: CtxAtivacao): Promise<Resultado> {
  const missing: string[] = [];
  let withoutSource = 0;
  for (const [fileLocal, marcador] of PATHS_WITH_GATE) {
    const src = readSource(ctx.raiz, fileLocal);
    if (src === null) {
      withoutSource++;
      continue;
    }
    if (!src.includes(marcador)) missing.push(`${fileLocal} — sem \`${marcador}\``);
  }
  if (missing.length > 0) {
    return { status: "FAIL", detalhe: "um caminho de resposta perdeu o gate — NÃO ative até consertar", linhas: missing };
  }
  if (withoutSource === PATHS_WITH_GATE.length) {
    return {
      status: "INFO",
      detalhe:
        "código-fonte não disponível aqui (imagem buildada) — a cobertura dos caminhos é garantida pelo CI " +
        "(testes J20 em docs/testing/user-journey-map.md). Rode de um checkout para a verificação estática.",
    };
  }
  return {
    status: "PASS",
    detalhe: `${PATHS_WITH_GATE.length - withoutSource}/${PATHS_WITH_GATE.length} caminhos verificados — todos consultam a mesma regra`,
  };
}

export async function checkImpactoConversas(ctx: CtxAtivacao): Promise<Resultado> {
  const CAP = 50000;
  const { rows } = await ctx.pool.query(
    `select cv.id as conversation_id, cv.status, cv.last_inbound_at, cv.bot_silenced_until, cv.assignee_kind,
            (cv.metadata->'ai_com_dono') = 'true'::jsonb as ai_com_dono,
            coalesce(ct.name, ct.display_name) as name, ct.phone_number, ct.force_human, ct.ai_authorized_at
       from conversations cv
       join contacts ct on ct.id = cv.contact_id and ct.organization_id = cv.organization_id
      where cv.organization_id = $1 and cv.channel_session_id = $2 and cv.is_group = false
      limit ${CAP}`,
    [ctx.organizationId, ctx.channelSessionId],
  );
  const nowLocal2 = new Date();


  const pairToday = pairOfGate(ctx.channelMetadata);
  const pairAfter = pairAfterOfApply(ctx);
  const lose: Array<Record<string, unknown>> = [];
  const gain: Array<Record<string, unknown>> = [];
  let keep = 0;
  let alreadyBlocked = 0;
  for (const r of rows) {
    const todayLocal = decidirElegibilidade(state(r, pairToday, ctx.ttlMs, nowLocal2));
    const depois = decidirElegibilidade(state(r, pairAfter, ctx.ttlMs, nowLocal2));
    if (todayLocal.permite && !depois.permite) lose.push(r);
    else if (!todayLocal.permite && depois.permite) gain.push(r);
    else if (depois.permite) keep++;
    else alreadyBlocked++;
  }
  const capped = rows.length === CAP;
  const recent = (r: Record<string, unknown>) =>
    r.last_inbound_at != null &&
    nowLocal2.getTime() - new Date(r.last_inbound_at as string).getTime() < 7 * 24 * 3600 * 1000;
  const loseActive = lose.filter(recent).length;
  const mask = (t: unknown) => (typeof t === "string" && t ? t.replace(/\d(?=\d{4})/g, "•") : "(sem)");
  const byRecency = (a: Record<string, unknown>, b: Record<string, unknown>) =>
    new Date((b.last_inbound_at as string) ?? 0).getTime() -
    new Date((a.last_inbound_at as string) ?? 0).getTime();
  const sample = (list: Array<Record<string, unknown>>) =>
    list
      .slice()
      .sort(byRecency)
      .slice(0, ctx.opcoes.tamAmostra)
      .map(
        (r) =>
          `  ${r.conversation_id as string}  ·  ${((r.name as string) ?? "(sem nome)").slice(0, 24).padEnd(24)}  ·  ` +
          `${mask(r.phone_number)}  ·  status=${r.status as string}  ·  ` +
          `último inbound: ${r.last_inbound_at ? new Date(r.last_inbound_at as string).toISOString().slice(0, 10) : "(nunca)"}`,
      );
  if (ctx.alvoModo === "open") {
    const sampleLocal = sample(gain);
    return {
      status: "INFO",
      detalhe:
        `DESLIGAR o gate (open) devolve o canal ao comportamento de hoje: ${gain.length} conversa(s) que o gate bloqueava ` +
        `passam a ser atendidas pela IA. ${alreadyBlocked} continuam bloqueadas por handoff/silêncio/dono humano.` +
        (capped ? ` ⚠️  amostrado em ${CAP} conversas — o total pode ser maior.` : ""),
      linhas: sampleLocal.length
        ? [`amostra (as ${sampleLocal.length} mais recentes que passam a ser atendidas — telefone mascarado):`, ...sampleLocal]
        : ["nenhuma conversa bloqueada pelo gate neste canal"],
    };
  }
  const sampleLocal2 = sample(lose);
  return {
    status: "INFO",
    detalhe:
      `${lose.length} conversa(s) deixam de ser atendidas pela IA ao ligar (dessas, ${loseActive} com inbound nos últimos 7 dias). ` +
      `${keep} seguem elegíveis (contato já autorizado por origem). ` +
      `${alreadyBlocked} já não recebiam IA hoje (handoff/silêncio/dono humano).` +
      (capped ? ` ⚠️  amostrado em ${CAP} conversas — o total pode ser maior.` : ""),
    linhas: sampleLocal2.length
      ? [`amostra (as ${sampleLocal2.length} mais recentes que perdem a IA — telefone mascarado):`, ...sampleLocal2]
      : ["nenhuma conversa perde a IA (nenhuma estava sendo atendida automaticamente)"],
  };
}

export async function checkCampanhas(ctx: CtxAtivacao): Promise<Resultado> {
  const { rows } = await ctx.pool.query(
    `select settings->'campanhas_whatsapp' as c from organizations where id = $1`,
    [ctx.organizationId],
  );
  const raw = rows[0]?.c ?? null;
  if (raw === null || (Array.isArray(raw) && raw.length === 0)) {
    return {
      status: "INFO",
      detalhe:
        "nenhuma campanha registrada. OK — o Respondi e a retomada manual continuam autorizando. " +
        "Campanha Meta/Google que cai direto no WhatsApp só autoriza quando registrada aqui.",
    };
  }
  if (!Array.isArray(raw)) {
    return { status: "FAIL", detalhe: "`campanhas_whatsapp` existe mas não é um array — corrija o JSON antes de ligar" };
  }
  const valid = parseCampanhas(raw);
  const invalid = raw.length - valid.length;
  const rowsLocal3: string[] = [];
  if (invalid > 0) rowsLocal3.push(`${invalid} entrada(s) descartada(s) por formato inválido (schema Zod) — ignoradas em runtime`);

  const dangers: string[] = [];
  for (const c of valid) {
    const reason = campanhaPerigosa(c);
    const scope = c.channel_session_id
      ? c.channel_session_id === ctx.channelSessionId
        ? "ESTE canal"
        : `outro canal (${c.channel_session_id})`
      : "qualquer canal da org";
    rowsLocal3.push(`  "${c.id}" [${scope}] · ${c.match.tipo} "${c.match.valor}"` + (reason ? `  ⚠️  ${reason}` : "  ✓"));
    if (reason && (!c.channel_session_id || c.channel_session_id === ctx.channelSessionId)) {
      dangers.push(`"${c.id}": ${reason}`);
    }
  }
  if (dangers.length > 0) {
    if (ctx.opcoes.campanhasPerigosasOk) {
      return { status: "WARN", detalhe: "campanha de match genérico — seguindo por --campanhas-perigosas-ok", linhas: [...rowsLocal3, ...dangers] };
    }
    return {
      status: "FAIL",
      detalhe:
        `${dangers.length} campanha(s) com match que casa conversa comum — ligariam a IA para quase todo mundo, ` +
        `derrotando o gate. Ajuste a frase (específica, longa) ou passe --campanhas-perigosas-ok.`,
      linhas: [...rowsLocal3, "", "perigosas:", ...dangers],
    };
  }
  if (invalid > 0) {
    return {
      status: "WARN",
      detalhe:
        `${invalid} de ${raw.length} entrada(s) de campanha são inválidas e serão IGNORADAS em runtime — ` +
        `o operador provavelmente acha que elas funcionam. Corrija o JSON (schema em lib/ai/elegibilidade/campanha.ts).`,
      linhas: rowsLocal3,
    };
  }
  return { status: "PASS", detalhe: `${valid.length} campanha(s) válida(s), nenhuma com match genérico`, linhas: rowsLocal3 };
}

export async function checkRespondiAutoriza(ctx: CtxAtivacao): Promise<Resultado> {
  const rowsLocal4: string[] = [];
  const { rows } = await ctx.pool.query(
    `select name, is_active from webhook_sources where organization_id = $1 order by created_at`,
    [ctx.organizationId],
  );
  const active = rows.filter((r) => r.is_active);
  rowsLocal4.push(
    rows.length === 0
      ? "nenhuma `webhook_sources` — nenhum formulário externo entrega leads nesta org ainda."
      : `${active.length}/${rows.length} fonte(s) de webhook ativa(s): ${active.map((r) => r.name as string).join(", ") || "(nenhuma ativa)"}`,
  );

  const route = readSource(ctx.raiz, "app/api/v1/webhooks/in/[token]/route.ts");
  const sourceOk = route === null ? null : route.includes("autorizarContatoParaIA") && route.includes("respondi:");
  if (sourceOk === false) {
    return { status: "FAIL", detalhe: "a rota de webhook NÃO chama `autorizarContatoParaIA` — o Respondi não autorizaria", linhas: rowsLocal4 };
  }
  rowsLocal4.push(
    sourceOk === true
      ? "rota de webhook chama `autorizarContatoParaIA` com reason `respondi:<form>:<sub>` — cada submissão autoriza SÓ aquele contato"
      : "código não verificável aqui — comportamento coberto por J20.6 no user-journey-map",
  );

  const { rows: g } = await ctx.pool.query(
    `select has_column_privilege('service_role', 'public.contacts', 'ai_authorized_at', 'UPDATE') as pode`,
  );
  if (g[0]?.pode === false) {
    return { status: "FAIL", detalhe: "service_role NÃO tem UPDATE em contacts.ai_authorized_at — o webhook não conseguiria autorizar", linhas: rowsLocal4 };
  }
  rowsLocal4.push("service_role pode UPDATE contacts.ai_authorized_at — autorização individual funciona");
  return {
    status: rows.length === 0 ? "WARN" : "PASS",
    detalhe:
      rows.length === 0
        ? "sem fonte de webhook configurada — configure o Respondi para os leads novos entrarem e se autorizarem"
        : "leads novos do Respondi conseguem se autorizar individualmente pela origem elegível",
    linhas: rowsLocal4,
  };
}

export async function checkDenyByDefault(ctx: CtxAtivacao): Promise<Resultado> {
  const rowsLocal5: string[] = [];
  const nowLocal3 = new Date();
  const pairAfterLocal = pairAfterOfApply(ctx);

  const { rows: outliers } = await ctx.pool.query(
    `select count(*)::int as n from contacts
      where organization_id = $1 and ai_authorized_at is not null
        and (ai_authorized_reason is null
             or ai_authorized_reason !~ '^(respondi:|campanha:|automacao:|retomada_manual)')`,
    [ctx.organizationId],
  );
  const outlierCount = Number(outliers[0]?.n ?? 0);
  if (outlierCount > 0) {
    return {
      status: "FAIL",
      detalhe:
        `${outlierCount} contato(s) com ai_authorized_at mas SEM reason de origem elegível — ` +
        `alguém autorizou fora do produto. Investigue antes de ligar o gate.`,
    };
  }
  rowsLocal5.push("toda autorização existente veio de uma origem elegível (respondi:/campanha:/automacao:/retomada_manual)");

  const { rows: old } = await ctx.pool.query(
    `select ct.id, ct.created_at, ct.ai_authorized_at, ct.force_human,
            cv.assignee_kind, cv.bot_silenced_until
       from contacts ct
       join conversations cv on cv.contact_id = ct.id and cv.organization_id = ct.organization_id
      where ct.organization_id = $1 and cv.channel_session_id = $2 and ct.ai_authorized_at is null
      order by ct.created_at asc
      limit 8`,
    [ctx.organizationId, ctx.channelSessionId],
  );
  let allDenied = true;
  for (const r of old) {
    const d = decidirElegibilidade(state(r, pairAfterLocal, ctx.ttlMs, nowLocal3));
    if (d.permite) allDenied = false;
    rowsLocal5.push(
      `  contato ${r.id as string} (desde ${new Date(r.created_at as string).toISOString().slice(0, 10)}) → ` +
        `${d.permite ? "❌ AUTORIZADO?!" : "não autorizado"} (${d.motivo})`,
    );
  }
  if (old.length === 0) rowsLocal5.push("  (nenhum contato antigo sem autorização neste canal para amostrar)");
  if (!allDenied) {
    return { status: "FAIL", detalhe: "um contato antigo/sem-origem seria atendido pela IA em modo allowlist — a regra está furada", linhas: rowsLocal5 };
  }

  const yesNew = decidirElegibilidade(state(rowSimulated(null), pairAfterLocal, ctx.ttlMs, nowLocal3));
  const yesExpired = decidirElegibilidade(
    state(
      rowSimulated(new Date(nowLocal3.getTime() - ctx.ttlMs - 86_400_000).toISOString()),
      pairAfterLocal,
      ctx.ttlMs,
      nowLocal3,
    ),
  );
  rowsLocal5.push(
    `  simulação "mensagem nova, contato nunca autorizado" → ${yesNew.permite ? "❌" : "não responde"} (${yesNew.motivo})`,
    `  simulação "autorização mais velha que o TTL (${Math.round(ctx.ttlMs / 86_400_000)}d)" → ${yesExpired.permite ? "❌" : "não responde"} (${yesExpired.motivo})`,
  );
  if (yesNew.permite || yesExpired.permite) {
    return { status: "FAIL", detalhe: "a regra pura autorizou um caso que não deveria", linhas: rowsLocal5 };
  }
  return { status: "PASS", detalhe: "histórico, contato antigo, conversa anterior e submissão vencida NÃO autorizam", linhas: rowsLocal5 };
}

export function vereditoDepoisDoGate(
  ctx: CtxAtivacao,
  nowLocal4: Date = new Date(),
): {
  par: { ai_gate: unknown; ai_gate_mode: unknown };
  comOrigem: DecisaoDeElegibilidade;
  semOrigem: DecisaoDeElegibilidade;
} {
  const pairLocal = pairAfterOfApply(ctx);
  return {
    par: pairLocal,
    comOrigem: decidirElegibilidade(state(rowSimulated(nowLocal4.toISOString()), pairLocal, ctx.ttlMs, nowLocal4)),
    semOrigem: decidirElegibilidade(state(rowSimulated(null), pairLocal, ctx.ttlMs, nowLocal4)),
  };
}

export function checkPlanoDeEscrita(ctx: CtxAtivacao): Resultado {
  const gateCurrent = lerModoDoGate(ctx.channelMetadata.ai_gate);
  const accessCurrent = lerModoDeAcessoDaIa(ctx.channelMetadata);
  const markerCurrent = ctx.channelMetadata.ai_gate_mode ?? null;

  const markerExpired = markerCurrent === "pre_go_live";
  const consistent = gateCurrent === ctx.alvoModo && !markerExpired;
  const verdict = vereditoDepoisDoGate(ctx);
  const rowsLocal6 = [
    `ALVO: ${ctx.alvoModo === "allowlist" ? "LIGAR (allowlist)" : "DESLIGAR (open)"} o gate do canal ${ctx.channelSessionId}`,
    `estado atual: ai_gate = ${JSON.stringify(ctx.channelMetadata.ai_gate ?? null)} (${gateCurrent}) · ` +
      `ai_gate_mode = ${JSON.stringify(markerCurrent)} (${accessCurrent})`,
    "",
    "ÚNICA escrita que o --apply faz — os DOIS campos do gate, na mesma instrução:",
    `  update channel_sessions`,
    `     set metadata = jsonb_set(jsonb_set(coalesce(metadata,'{}'::jsonb),`,
    `                         '{ai_gate}', '"${ctx.alvoModo}"'), '{ai_gate_mode}', '"${ctx.alvoModo}"'),`,
    `         updated_at = now()`,
    `   where id = '${ctx.channelSessionId}' and organization_id = '${ctx.organizationId}';`,
    "",
    "NÃO escreve em: contacts (ZERO autorização em massa), conversations, ai_agents, organizations.",
    "",
    `efeito no motor: contato com autorização de origem válida → ${verdict.comOrigem.permite ? "responde" : "não responde"} ` +
      `(${verdict.comOrigem.motivo}); contato sem origem → ${verdict.semOrigem.permite ? "responde" : "não responde"} ` +
      `(${verdict.semOrigem.motivo})`,
  ];


  if ((markerCurrent === "pre_go_live" || accessCurrent === "pre_go_live") && ctx.alvoModo === "allowlist") {
    rowsLocal6.push(
      "⚠ o canal SAI do pré-go-live: a lista de testadores deixa de limitar as respostas e passa a valer a autorização por origem",
    );
  }
  if (consistent) {
    return { status: "WARN", detalhe: `o gate JÁ está coerente em '${ctx.alvoModo}' — o --apply seria no-op`, linhas: rowsLocal6 };
  }
  if (gateCurrent === ctx.alvoModo) {
    return {
      status: "INFO",
      detalhe: `o gate já está em '${ctx.alvoModo}', mas o marcador ainda diz ${JSON.stringify(markerCurrent)} — o --apply alinha os dois campos`,
      linhas: rowsLocal6,
    };
  }

  if (markerCurrent === "pre_go_live") {
    return {
      status: "INFO",
      detalhe:
        `transição ${gateCurrent} → ${ctx.alvoModo} nos dois campos do gate — o marcador ainda diz ` +
        `${JSON.stringify(markerCurrent)}: o --apply alinha os dois`,
      linhas: rowsLocal6,
    };
  }
  return { status: "INFO", detalhe: `transição ${gateCurrent} → ${ctx.alvoModo} nos dois campos do gate`, linhas: rowsLocal6 };
}

// A lista ordenada

export function montarPreflights(
  ctx: CtxAtivacao,
): Array<{ nome: string; run: () => Promise<Resultado> }> {
  return [
    { nome: "Schema · migration 0203 (contacts.ai_authorized_at)", run: () => checkSchema0203(ctx) },
    { nome: "Query de elegibilidade · executa sem erro", run: () => checkQueryElegibilidade(ctx) },
    { nome: "Agente · há quem a IA use neste canal", run: () => checkAgentePublicado(ctx) },
    { nome: "Cobertura · todo caminho de resposta automática respeita o gate", run: () => checkCoberturaDosCaminhos(ctx) },
    { nome: "Impacto · conversas que ficam sem IA ao ligar 'allowlist'", run: () => checkImpactoConversas(ctx) },
    { nome: "Campanhas · organizations.settings.campanhas_whatsapp", run: () => checkCampanhas(ctx) },
    { nome: "Respondi · leads novos podem se autorizar pela origem", run: () => checkRespondiAutoriza(ctx) },
    { nome: "Deny-by-default · histórico / contato antigo / mensagem sem origem NÃO autoriza", run: () => checkDenyByDefault(ctx) },
    { nome: "Escrita · o que o --apply vai (e não vai) mudar", run: async () => checkPlanoDeEscrita(ctx) },
  ];
}

export type { CampanhaWhatsapp };
