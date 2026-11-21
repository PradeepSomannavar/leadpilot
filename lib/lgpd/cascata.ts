/** A CASCATA DE ANONIMIZAÇÃO — os passos 2 a 4, num lugar só (issues #310 e #701). */

/** O sufixo que marca uma lead já redigida. É ele que torna a retomada segura. */
export const SUFIXO_ANONIMIZADO = " (anonimizado)";

/** Quanto do título original sobrevive. O resto é PII em potencial. */
export const TITULO_PRESERVADO = 20;

/** O payload que substitui o conteúdo de uma atividade. */
export const PAYLOAD_REDIGIDO: Record<string, unknown> = { redacted: true };

/**
 * Os status em que a régua de recuperação ainda CORRE — e portanto ainda pode
 * mandar mensagem ou abrir aviso.
 */
export const STATUS_DA_REGUA_VIVA = [
  "active",
  "waiting_reply",
  // Dorme, mas corre: tem hora marcada para voltar a falar. Deixá-lo de fora
  // faria o expurgo passar ao largo de uma régua que acorda meses depois.
  "dormente",
  "paused_handoff",
  "paused_manual",
] as const;

/**
 * O motivo gravado em `cancel_reason` — curto, sem PII, e greppável na
 * auditoria, no mesmo vocabulário de `nono_digito_merge`.
 */
export const MOTIVO_CANCELAMENTO_POR_LGPD = "Anonymized contact (LGPD)";

export function jaRedigida(titulo: string | null): boolean {
  return (titulo ?? "").endsWith(SUFIXO_ANONIMIZADO);
}

export function tituloRedigido(titulo: string | null): string {
  return `${(titulo ?? "").slice(0, TITULO_PRESERVADO)}${SUFIXO_ANONIMIZADO}`;
}

/** A superfície do PostgREST que esta cascata usa — nada além disso. */
export interface Filtravel<T> extends PromiseLike<T> {
  eq(coluna: string, valor: string | boolean): Filtravel<T>;
  in(coluna: string, valores: string[]): Filtravel<T>;
  not(coluna: string, operador: "is", valor: null): Filtravel<T>;
  limit(n: number): Filtravel<T>;
}

export interface ClienteDaCascata {
  from(tabela: string): {
    select(colunas: string): Filtravel<{ data: unknown; error: { message: string } | null }>;
    update(patch: Record<string, unknown>): Filtravel<{ error: { message: string } | null }>;
  };
}

/** O texto-sentinela que marca uma nota de memória do agente JÁ redigida. */
export const NOTA_REDIGIDA = "(anonimizado)";

/**
 * O body que a anonimização do BANCO grava em toda mensagem redigida
 * (`fn_redigir_conversas_ao_anonimizar` e `fn_lgpd_cascade_redact_contact`). …
 */
export const MENSAGEM_REDIGIDA = "[mensagem anonimizada]";

/**
 * Redação do `tool_calls` de uma run (issue #1957). Cada passo vira
 * `{ step?, tool_name?, redacted: true, tool_calls: [{ tool_name }]
 */
export function redigirToolCalls(toolCalls: unknown): unknown[] {
  const passos = Array.isArray(toolCalls) ? (toolCalls as unknown[]) : [];
  return passos.map((p) => {
    const passo = (p ?? {}) as { step?: unknown; tool_name?: unknown; tool_calls?: unknown };
    const chamadas = Array.isArray(passo.tool_calls) ? (passo.tool_calls as unknown[]) : [];
    return {
      ...(typeof passo.step === "number" ? { step: passo.step } : {}),
      ...(typeof passo.tool_name === "string" ? { tool_name: passo.tool_name } : {}),
      redacted: true,
      tool_calls: chamadas.map((c) => {
        const nome = (c as { tool_name?: unknown } | null)?.tool_name;
        return { tool_name: typeof nome === "string" ? nome : "unknown" };
      }),
    };
  });
}

/** A run ainda tem passo não redigido? `[]` de nascença não tem. */
export function toolCallsPendentes(toolCalls: unknown): boolean {
  return (
    Array.isArray(toolCalls) &&
    toolCalls.some((p) => (p as { redacted?: unknown } | null)?.redacted !== true)
  );
}

export interface ResultadoDaRedacao {
  /** As leads cujo título foi redigido AGORA (não as que já estavam). */
  leadsRedigidas: string[];
  /** Quantas atividades foram redigidas AGORA. */
  atividadesRedigidas: number;
  /** Quantas notas de memória (lead_notes) foram redigidas AGORA (#1957). */
  memoriasRedigidas: number;
  /** Quantas runs de IA tiveram os argumentos de ferramentas redigidos AGORA (#1957). */
  runsRedigidas: number;
  /** Quantas linhas de lead_state tiveram next_action/qualification redigidas AGORA (#1957). */
  estadosRedigidos: number;
  /** Se o social_identity do contato foi removido AGORA (#1957). */
  socialIdentidadeRedigida: boolean;
  /** Quantas mensagens já anonimizadas tiveram a transcrição da mídia apagada AGORA (0497). */
  transcricoesRedigidas: number;
  /** As tabelas que esta execução REALMENTE tocou. */
  tabelas: string[];
  /** O que falhou. Best-effort não é motivo para a falha sumir do registro. */
  falhas: string[];
}

/** Houve trabalho? É o que separa uma retomada de um "não faltava nada". */
export function houveRedacao(r: ResultadoDaRedacao): boolean {
  return (
    r.leadsRedigidas.length > 0 ||
    r.atividadesRedigidas > 0 ||
    r.memoriasRedigidas > 0 ||
    r.runsRedigidas > 0 ||
    r.estadosRedigidos > 0 ||
    r.socialIdentidadeRedigida ||
    r.transcricoesRedigidas > 0
  );
}

/**
 * Passos 2 a 4 da cascata, idempotentes, para UM contato já anonimizado (ou
 * sendo anonimizado agora).
 */
export async function completarRedacaoDoContato(
  db: ClienteDaCascata,
  contato: { id: string; organizationId: string },
): Promise<ResultadoDaRedacao> {
  const leadsRedigidas: string[] = [];
  const falhas: string[] = [];
  const tabelas: string[] = [];

  // ── Passo 2 — leads do contato ──
  const { data: leadData, error: leadSelErr } = await db
    .from("crm_leads")
    .select("id, title")
    .eq("organization_id", contato.organizationId)
    .eq("contact_id", contato.id);
  if (leadSelErr) falhas.push(`crm_leads select: ${leadSelErr.message}`);

  const leads = (leadData ?? []) as { id: string; title: string | null }[];
  for (const row of leads) {
    if (jaRedigida(row.title)) continue;
    const { error } = await db
      .from("crm_leads")
      .update({ title: tituloRedigido(row.title) })
      .eq("organization_id", contato.organizationId)
      .eq("id", row.id);
    if (error) falhas.push(`crm_leads ${row.id}: ${error.message}`);
    else leadsRedigidas.push(row.id);
  }
  if (leadsRedigidas.length > 0) tabelas.push("crm_leads");

  // Seleciona ANTES de escrever: ver o cabeçalho. Sem isto a varredura diária
  // reescreveria para sempre o que já está redigido, e a auditoria registraria …
  const { data: atvData, error: atvSelErr } = await db
    .from("crm_lead_activities")
    .select("id, payload")
    .eq("organization_id", contato.organizationId)
    .eq("contact_id", contato.id);
  if (atvSelErr) falhas.push(`crm_lead_activities select: ${atvSelErr.message}`);

  const pendentes = ((atvData ?? []) as { id: string; payload: unknown }[])
    .filter((a) => (a.payload as { redacted?: unknown } | null)?.redacted !== true)
    .map((a) => a.id);

  let atividadesRedigidas = 0;
  if (pendentes.length > 0) {
    const { error } = await db
      .from("crm_lead_activities")
      .update({ payload: PAYLOAD_REDIGIDO })
      .eq("organization_id", contato.organizationId)
      .in("id", pendentes);
    if (error) falhas.push(`crm_lead_activities: ${error.message}`);
    else {
      atividadesRedigidas = pendentes.length;
      tabelas.push("crm_lead_activities");
    }
  }

  // A cascata redigia contatos, leads e atividades — e deixava a régua de
  // recuperação CORRENDO.
  const { data: reguaData, error: reguaSelErr } = await db
    .from("followup_enrollments")
    .select("id")
    .eq("organization_id", contato.organizationId)
    .eq("contact_id", contato.id)
    .in("status", [...STATUS_DA_REGUA_VIVA]);
  if (reguaSelErr) falhas.push(`followup_enrollments select: ${reguaSelErr.message}`);

  const reguasVivas = ((reguaData ?? []) as { id: string }[]).map((r) => r.id);
  if (reguasVivas.length > 0) {
    const { error } = await db
      .from("followup_enrollments")
      .update({
        status: "cancelled",
        cancel_reason: MOTIVO_CANCELAMENTO_POR_LGPD,
        completed_at: new Date().toISOString(),
        // Soltar o relógio e o lease é parte do cancelamento: sem isto a linha
        // cancelada continua com cara de reivindicável para o claim do worker.
        next_eval_at: null,
        claimed_until: null,
      })
      .eq("organization_id", contato.organizationId)
      .in("id", reguasVivas);
    if (error) falhas.push(`followup_enrollments: ${error.message}`);
    // `tabelas` é o que a auditoria grava como tocado de verdade: numa retomada,
    // esta linha é a diferença entre "não faltava nada" e "a régua foi cortada".
    else tabelas.push("followup_enrollments");
  }

  // A cascata redigia o que o humano vê (conversas, leads, atividades) e a
  // régua — mas NÃO a memória que a IA grava sobre o contato.
  let memoriasRedigidas = 0;
  const { data: notaData, error: notaSelErr } = await db
    .from("lead_notes")
    .select("id, headline, body")
    .eq("organization_id", contato.organizationId)
    .eq("contact_id", contato.id);
  if (notaSelErr) falhas.push(`lead_notes select: ${notaSelErr.message}`);

  const notasPendentes = ((notaData ?? []) as { id: string; headline: string; body: string }[]).filter(
    (n) => n.headline !== NOTA_REDIGIDA || n.body !== NOTA_REDIGIDA,
  );
  for (const nota of notasPendentes) {
    const { error } = await db
      .from("lead_notes")
      .update({ headline: NOTA_REDIGIDA, body: NOTA_REDIGIDA, embedding: null })
      .eq("organization_id", contato.organizationId)
      .eq("id", nota.id);
    if (error) falhas.push(`lead_notes ${nota.id}: ${error.message}`);
    else memoriasRedigidas += 1;
  }
  if (memoriasRedigidas > 0) tabelas.push("lead_notes");

  // Issue #1957. `tool_calls` (jsonb) guarda os argumentos passados às
  // ferramentas — nome do contato e trechos do que a pessoa escreveu — e …
  let runsRedigidas = 0;
  const { data: runData, error: runSelErr } = await db
    .from("ai_agent_runs")
    .select("id, tool_calls")
    .eq("organization_id", contato.organizationId)
    .eq("contact_id", contato.id);
  if (runSelErr) falhas.push(`ai_agent_runs select: ${runSelErr.message}`);

  const runs = ((runData ?? []) as { id: string; tool_calls: unknown }[]).filter((run) =>
    toolCallsPendentes(run.tool_calls),
  );
  for (const run of runs) {
    const { error } = await db
      .from("ai_agent_runs")
      .update({ tool_calls: redigirToolCalls(run.tool_calls) })
      .eq("organization_id", contato.organizationId)
      .eq("id", run.id);
    if (error) falhas.push(`ai_agent_runs ${run.id}: ${error.message}`);
    else runsRedigidas += 1;
  }
  if (runsRedigidas > 0) tabelas.push("ai_agent_runs");

  // Issue #1957. `next_action` (texto) e `qualification` (jsonb) são texto
  // livre que pode citar o contato.
  let estadosRedigidos = 0;
  const { data: estadoData, error: estadoSelErr } = await db
    .from("lead_state")
    .select("id, next_action, qualification")
    .eq("organization_id", contato.organizationId)
    .eq("contact_id", contato.id);
  if (estadoSelErr) falhas.push(`lead_state select: ${estadoSelErr.message}`);

  const estados = ((estadoData ?? []) as { id: string; next_action: string | null; qualification: unknown }[]).filter(
    (e) => e.next_action !== null || JSON.stringify(e.qualification) !== "{}",
  );
  if (estados.length > 0) {
    const { error } = await db
      .from("lead_state")
      .update({ next_action: null, qualification: {} })
      .eq("organization_id", contato.organizationId)
      .in("id", estados.map((e) => e.id));
    if (error) falhas.push(`lead_state: ${error.message}`);
    else {
      estadosRedigidos = estados.length;
      tabelas.push("lead_state");
    }
  }

  // A RPC `fn_lgpd_cascade_redact_contact` zera o PII forte do contato (nome,
  // e-mail, telefone, CPF) mas NÃO toca `social_identity` (jsonb com o perfil …
  let socialIdentidadeRedigida = false;
  const { data: contatoRow, error: socialSelErr } = await db
    .from("contacts")
    .select("id, social_identity")
    .eq("organization_id", contato.organizationId)
    .eq("id", contato.id);
  if (socialSelErr) falhas.push(`contacts social_identity select: ${socialSelErr.message}`);

  const comSocial = ((contatoRow ?? []) as { id: string; social_identity: unknown }[]).find(
    (c) => c.social_identity !== null && c.social_identity !== undefined,
  );
  if (comSocial) {
    const { error } = await db
      .from("contacts")
      .update({ social_identity: null })
      .eq("organization_id", contato.organizationId)
      .eq("id", comSocial.id);
    if (error) falhas.push(`contacts social_identity: ${error.message}`);
    else {
      socialIdentidadeRedigida = true;
      tabelas.push("contacts:social_identity");
    }
  }

  // Achado na triagem do #1988. O banco redige o body da mensagem na virada de
  // is_anonymized, e até a 0497 deixava a transcrição do áudio (e o OCR da …
  let transcricoesRedigidas = 0;
  const { data: transcData, error: transcSelErr } = await db
    .from("messages")
    .select("id")
    .eq("organization_id", contato.organizationId)
    .eq("contact_id", contato.id)
    .eq("body", MENSAGEM_REDIGIDA)
    .not("media_derived_text", "is", null);
  if (transcSelErr) falhas.push(`messages media_derived_text select: ${transcSelErr.message}`);

  const comTranscricao = ((transcData ?? []) as { id: string }[]).length;
  if (comTranscricao > 0) {
    const { error } = await db
      .from("messages")
      .update({ media_derived_text: null })
      .eq("organization_id", contato.organizationId)
      .eq("contact_id", contato.id)
      .eq("body", MENSAGEM_REDIGIDA)
      .not("media_derived_text", "is", null);
    if (error) falhas.push(`messages media_derived_text: ${error.message}`);
    else {
      transcricoesRedigidas = comTranscricao;
      tabelas.push("messages:media_derived_text");
    }
  }

  return {
    leadsRedigidas,
    atividadesRedigidas,
    memoriasRedigidas,
    runsRedigidas,
    estadosRedigidos,
    socialIdentidadeRedigida,
    transcricoesRedigidas,
    tabelas,
    falhas,
  };
}

/**
 * Quantos contatos anonimizados a rodada CHEGA A OLHAR. Alto de propósito: ele
 * limita a leitura, não o trabalho.
 */
export const MAX_CONTATOS_EXAMINADOS = 5000;

/**
 * Quantos contatos a rodada CONSERTA. Este é o teto que protege o relógio do
 * cron, no espírito do `MAX_LOTES` da poda — e ele não causa starvation porque …
 */
export const MAX_CONTATOS_POR_VARREDURA = 200;

/**
 * Contatos por ida ao banco na DETECÇÃO. `.in()` vira lista na query string, e
 * 100 UUIDs já dão ~3,7 KB de URL — perto do que proxies costumam recusar.
 */
export const CONTATOS_POR_BLOCO = 100;

export interface ContatoCompletado {
  contactId: string;
  organizationId: string;
  resultado: ResultadoDaRedacao;
}

export interface ResultadoDaVarredura {
  /** Quantos contatos anonimizados foram EXAMINADOS. */
  examinados: number;
  /** Quantos deles tinham resíduo. */
  comResiduo: number;
  /** Só os que foram completados agora. */
  completados: ContatoCompletado[];
  /** Sobrou trabalho para a rodada seguinte (por teto de conserto ou de leitura). */
  temResto: boolean;
  falhas: string[];
}

/** Um contato tem resíduo se alguma lead, atividade, memória, run, estado, identidade social ou transcrição dele ainda não foi redigida. */
function idsComResiduo(argumentos: {
  leads: { contact_id: string | null; title: string | null }[];
  atividades: { contact_id: string | null; payload: unknown }[];
  notas: { contact_id: string | null; headline: string; body: string }[];
  runs: { contact_id: string | null; tool_calls: unknown }[];
  estados: { contact_id: string | null; next_action: string | null; qualification: unknown }[];
  sociais: { id: string; social_identity: unknown }[];
  /** Já filtradas no banco: mensagem anonimizada que ainda guarda transcrição. */
  transcricoes: { contact_id: string | null }[];
}): Set<string> {
  const { leads, atividades, notas, runs, estados, sociais, transcricoes } = argumentos;
  const comResiduo = new Set<string>();
  for (const l of leads) {
    if (l.contact_id && !jaRedigida(l.title)) comResiduo.add(l.contact_id);
  }
  for (const a of atividades) {
    if (a.contact_id && (a.payload as { redacted?: unknown } | null)?.redacted !== true) {
      comResiduo.add(a.contact_id);
    }
  }
  for (const n of notas) {
    if (n.contact_id && (n.headline !== NOTA_REDIGIDA || n.body !== NOTA_REDIGIDA)) {
      comResiduo.add(n.contact_id);
    }
  }
  for (const r of runs) {
    if (r.contact_id && toolCallsPendentes(r.tool_calls)) comResiduo.add(r.contact_id);
  }
  for (const e of estados) {
    if (e.contact_id && (e.next_action !== null || JSON.stringify(e.qualification) !== "{}")) {
      comResiduo.add(e.contact_id);
    }
  }
  for (const s of sociais) {
    if (s.social_identity !== null && s.social_identity !== undefined) comResiduo.add(s.id);
  }
  for (const m of transcricoes) {
    if (m.contact_id) comResiduo.add(m.contact_id);
  }
  return comResiduo;
}

/**
 * Varre contatos já anonimizados e completa a cascata de quem ficou pela
 * metade. É este o laço que torna a correção alcançável sem clique.
 */
export async function varrerRedacoesIncompletas(
  db: ClienteDaCascata,
  teto: number = MAX_CONTATOS_POR_VARREDURA,
): Promise<ResultadoDaVarredura> {
  const vazio = (falhas: string[]): ResultadoDaVarredura => ({
    examinados: 0,
    comResiduo: 0,
    completados: [],
    temResto: false,
    falhas,
  });

  const { data, error } = await db
    .from("contacts")
    .select("id, organization_id")
    .eq("is_anonymized", true)
    .limit(MAX_CONTATOS_EXAMINADOS);
  if (error) return vazio([`contacts: ${error.message}`]);

  const contatos = (data ?? []) as { id: string; organization_id: string }[];
  const orgDe = new Map(contatos.map((c) => [c.id, c.organization_id]));
  const falhas: string[] = [];
  const pendentes: string[] = [];

  for (let i = 0; i < contatos.length; i += CONTATOS_POR_BLOCO) {
    const bloco = contatos.slice(i, i + CONTATOS_POR_BLOCO).map((c) => c.id);

    const { data: leads, error: leadErr } = await db
      .from("crm_leads")
      .select("contact_id, title")
      .in("contact_id", bloco);
    if (leadErr) falhas.push(`crm_leads varredura: ${leadErr.message}`);

    const { data: atvs, error: atvErr } = await db
      .from("crm_lead_activities")
      .select("contact_id, payload")
      .in("contact_id", bloco);
    if (atvErr) falhas.push(`crm_lead_activities varredura: ${atvErr.message}`);

    const { data: notas, error: notaErr } = await db
      .from("lead_notes")
      .select("contact_id, headline, body")
      .in("contact_id", bloco);
    if (notaErr) falhas.push(`lead_notes varredura: ${notaErr.message}`);

    const { data: runs, error: runErr } = await db
      .from("ai_agent_runs")
      .select("contact_id, tool_calls")
      .in("contact_id", bloco);
    if (runErr) falhas.push(`ai_agent_runs varredura: ${runErr.message}`);

    const { data: estados, error: estadoErr } = await db
      .from("lead_state")
      .select("contact_id, next_action, qualification")
      .in("contact_id", bloco);
    if (estadoErr) falhas.push(`lead_state varredura: ${estadoErr.message}`);

    // A identidade social vive NO contato (não numa tabela vizinha), então entra
    // no bloco como um IN sobre os ids já examinados.
    const { data: sociais, error: socialErr } = await db
      .from("contacts")
      .select("id, social_identity")
      .in("id", bloco);
    if (socialErr) falhas.push(`contacts social_identity varredura: ${socialErr.message}`);

    // Filtrado no BANCO, ao contrário das consultas acima: um contato tem
    // milhares de mensagens, e trazer todas para decidir em memória custaria a …
    const { data: transcricoes, error: transcErr } = await db
      .from("messages")
      .select("contact_id")
      .in("contact_id", bloco)
      .eq("body", MENSAGEM_REDIGIDA)
      .not("media_derived_text", "is", null);
    if (transcErr) falhas.push(`messages media_derived_text varredura: ${transcErr.message}`);

    const achados = idsComResiduo({
      leads: (leads ?? []) as { contact_id: string | null; title: string | null }[],
      atividades: (atvs ?? []) as { contact_id: string | null; payload: unknown }[],
      notas: (notas ?? []) as { contact_id: string | null; headline: string; body: string }[],
      runs: (runs ?? []) as { contact_id: string | null; tool_calls: unknown }[],
      estados: (estados ?? []) as {
        contact_id: string | null;
        next_action: string | null;
        qualification: unknown;
      }[],
      sociais: (sociais ?? []) as { id: string; social_identity: unknown }[],
      transcricoes: (transcricoes ?? []) as { contact_id: string | null }[],
    });
    // A detecção não filtra org (ver o cabeçalho): um `contact_id` que não
    // saiu da lista de contatos anonimizados não vira visita.
    for (const id of achados) if (orgDe.has(id)) pendentes.push(id);
  }

  const completados: ContatoCompletado[] = [];
  for (const id of pendentes.slice(0, teto)) {
    const resultado = await completarRedacaoDoContato(db, {
      id,
      organizationId: orgDe.get(id) as string,
    });
    falhas.push(...resultado.falhas);
    if (houveRedacao(resultado)) {
      completados.push({ contactId: id, organizationId: orgDe.get(id) as string, resultado });
    }
  }

  return {
    examinados: contatos.length,
    comResiduo: pendentes.length,
    completados,
    temResto: pendentes.length > teto || contatos.length >= MAX_CONTATOS_EXAMINADOS,
    falhas,
  };
}
