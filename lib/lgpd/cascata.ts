

/** O sufixo que marca uma lead já redigida. É ele que torna a retomada segura. */
export const SUFIXO_ANONIMIZADO = " (anonimizado)";

/** Quanto do título original sobrevive. O resto é PII em potencial. */
export const TITULO_PRESERVADO = 20;


export const PAYLOAD_REDIGIDO: Record<string, unknown> = { redacted: true };


export const STATUS_DA_REGUA_VIVA = [
  "active",
  "waiting_reply",


  "dormente",
  "paused_handoff",
  "paused_manual",
] as const;

/**
 * O motivo gravado em `cancel_reason` — curto, sem PII, e greppável na
 * auditoria, no mesmo vocabulário de `nono_digito_merge`.
 */
export const MOTIVO_CANCELAMENTO_POR_LGPD = "Anonymized contact (LGPD)";

export function jaRedigida(title: string | null): boolean {
  return (title ?? "").endsWith(SUFIXO_ANONIMIZADO);
}

export function tituloRedigido(title: string | null): string {
  return `${(title ?? "").slice(0, TITULO_PRESERVADO)}${SUFIXO_ANONIMIZADO}`;
}


export interface Filtravel<T> extends PromiseLike<T> {
  eq(column: string, value: string | boolean): Filtravel<T>;
  in(column: string, values: string[]): Filtravel<T>;
  not(column: string, operator: "is", value: null): Filtravel<T>;
  limit(n: number): Filtravel<T>;
}

export interface ClienteDaCascata {
  from(table: string): {
    select(columns: string): Filtravel<{ data: unknown; error: { message: string } | null }>;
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
  const steps = Array.isArray(toolCalls) ? (toolCalls as unknown[]) : [];
  return steps.map((p) => {
    const step = (p ?? {}) as { step?: unknown; tool_name?: unknown; tool_calls?: unknown };
    const calls = Array.isArray(step.tool_calls) ? (step.tool_calls as unknown[]) : [];
    return {
      ...(typeof step.step === "number" ? { step: step.step } : {}),
      ...(typeof step.tool_name === "string" ? { tool_name: step.tool_name } : {}),
      redacted: true,
      tool_calls: calls.map((c) => {
        const name = (c as { tool_name?: unknown } | null)?.tool_name;
        return { tool_name: typeof name === "string" ? name : "unknown" };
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

  socialIdentidadeRedigida: boolean;

  transcricoesRedigidas: number;

  tabelas: string[];

  falhas: string[];
}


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


export async function completarRedacaoDoContato(
  db: ClienteDaCascata,
  contact: { id: string; organizationId: string },
): Promise<ResultadoDaRedacao> {
  const leadsRedacted: string[] = [];
  const failures: string[] = [];
  const tables: string[] = [];


  const { data: leadData, error: leadSelErr } = await db
    .from("crm_leads")
    .select("id, title")
    .eq("organization_id", contact.organizationId)
    .eq("contact_id", contact.id);
  if (leadSelErr) failures.push(`crm_leads select: ${leadSelErr.message}`);

  const leads = (leadData ?? []) as { id: string; title: string | null }[];
  for (const row of leads) {
    if (jaRedigida(row.title)) continue;
    const { error } = await db
      .from("crm_leads")
      .update({ title: tituloRedigido(row.title) })
      .eq("organization_id", contact.organizationId)
      .eq("id", row.id);
    if (error) failures.push(`crm_leads ${row.id}: ${error.message}`);
    else leadsRedacted.push(row.id);
  }
  if (leadsRedacted.length > 0) tables.push("crm_leads");

  // Seleciona ANTES de escrever: ver o cabeçalho. Sem isto a varredura diária
  // reescreveria para sempre o que já está redigido, e a auditoria registraria …
  const { data: activityData, error: activitySelectError } = await db
    .from("crm_lead_activities")
    .select("id, payload")
    .eq("organization_id", contact.organizationId)
    .eq("contact_id", contact.id);
  if (activitySelectError) failures.push(`crm_lead_activities select: ${activitySelectError.message}`);

  const pendingItems = ((activityData ?? []) as { id: string; payload: unknown }[])
    .filter((a) => (a.payload as { redacted?: unknown } | null)?.redacted !== true)
    .map((a) => a.id);

  let activitiesRedacted = 0;
  if (pendingItems.length > 0) {
    const { error } = await db
      .from("crm_lead_activities")
      .update({ payload: PAYLOAD_REDIGIDO })
      .eq("organization_id", contact.organizationId)
      .in("id", pendingItems);
    if (error) failures.push(`crm_lead_activities: ${error.message}`);
    else {
      activitiesRedacted = pendingItems.length;
      tables.push("crm_lead_activities");
    }
  }



  const { data: scheduleData, error: scheduleSelErr } = await db
    .from("followup_enrollments")
    .select("id")
    .eq("organization_id", contact.organizationId)
    .eq("contact_id", contact.id)
    .in("status", [...STATUS_DA_REGUA_VIVA]);
  if (scheduleSelErr) failures.push(`followup_enrollments select: ${scheduleSelErr.message}`);

  const schedulesLiveItems = ((scheduleData ?? []) as { id: string }[]).map((r) => r.id);
  if (schedulesLiveItems.length > 0) {
    const { error } = await db
      .from("followup_enrollments")
      .update({
        status: "cancelled",
        cancel_reason: MOTIVO_CANCELAMENTO_POR_LGPD,
        completed_at: new Date().toISOString(),


        next_eval_at: null,
        claimed_until: null,
      })
      .eq("organization_id", contact.organizationId)
      .in("id", schedulesLiveItems);
    if (error) failures.push(`followup_enrollments: ${error.message}`);
    // `tabelas` é o que a auditoria grava como tocado de verdade: numa retomada,
    // esta linha é a diferença entre "não faltava nada" e "a régua foi cortada".
    else tables.push("followup_enrollments");
  }



  let memoriesRedacted = 0;
  const { data: noteData, error: noteSelErr } = await db
    .from("lead_notes")
    .select("id, headline, body")
    .eq("organization_id", contact.organizationId)
    .eq("contact_id", contact.id);
  if (noteSelErr) failures.push(`lead_notes select: ${noteSelErr.message}`);

  const notesPendingItems = ((noteData ?? []) as { id: string; headline: string; body: string }[]).filter(
    (n) => n.headline !== NOTA_REDIGIDA || n.body !== NOTA_REDIGIDA,
  );
  for (const note of notesPendingItems) {
    const { error } = await db
      .from("lead_notes")
      .update({ headline: NOTA_REDIGIDA, body: NOTA_REDIGIDA, embedding: null })
      .eq("organization_id", contact.organizationId)
      .eq("id", note.id);
    if (error) failures.push(`lead_notes ${note.id}: ${error.message}`);
    else memoriesRedacted += 1;
  }
  if (memoriesRedacted > 0) tables.push("lead_notes");



  let runsRedacted = 0;
  const { data: runData, error: runSelErr } = await db
    .from("ai_agent_runs")
    .select("id, tool_calls")
    .eq("organization_id", contact.organizationId)
    .eq("contact_id", contact.id);
  if (runSelErr) failures.push(`ai_agent_runs select: ${runSelErr.message}`);

  const runs = ((runData ?? []) as { id: string; tool_calls: unknown }[]).filter((run) =>
    toolCallsPendentes(run.tool_calls),
  );
  for (const run of runs) {
    const { error } = await db
      .from("ai_agent_runs")
      .update({ tool_calls: redigirToolCalls(run.tool_calls) })
      .eq("organization_id", contact.organizationId)
      .eq("id", run.id);
    if (error) failures.push(`ai_agent_runs ${run.id}: ${error.message}`);
    else runsRedacted += 1;
  }
  if (runsRedacted > 0) tables.push("ai_agent_runs");



  let statesRedacted = 0;
  const { data: stateData, error: stateSelErr } = await db
    .from("lead_state")
    .select("id, next_action, qualification")
    .eq("organization_id", contact.organizationId)
    .eq("contact_id", contact.id);
  if (stateSelErr) failures.push(`lead_state select: ${stateSelErr.message}`);

  const states = ((stateData ?? []) as { id: string; next_action: string | null; qualification: unknown }[]).filter(
    (e) => e.next_action !== null || JSON.stringify(e.qualification) !== "{}",
  );
  if (states.length > 0) {
    const { error } = await db
      .from("lead_state")
      .update({ next_action: null, qualification: {} })
      .eq("organization_id", contact.organizationId)
      .in("id", states.map((e) => e.id));
    if (error) failures.push(`lead_state: ${error.message}`);
    else {
      statesRedacted = states.length;
      tables.push("lead_state");
    }
  }

  // A RPC `fn_lgpd_cascade_redact_contact` zera o PII forte do contato (nome,
  // e-mail, telefone, CPF) mas NÃO toca `social_identity` (jsonb com o perfil …
  let socialIdentityRedacted = false;
  const { data: contactRow, error: socialSelErr } = await db
    .from("contacts")
    .select("id, social_identity")
    .eq("organization_id", contact.organizationId)
    .eq("id", contact.id);
  if (socialSelErr) failures.push(`contacts social_identity select: ${socialSelErr.message}`);

  const withSocial = ((contactRow ?? []) as { id: string; social_identity: unknown }[]).find(
    (c) => c.social_identity !== null && c.social_identity !== undefined,
  );
  if (withSocial) {
    const { error } = await db
      .from("contacts")
      .update({ social_identity: null })
      .eq("organization_id", contact.organizationId)
      .eq("id", withSocial.id);
    if (error) failures.push(`contacts social_identity: ${error.message}`);
    else {
      socialIdentityRedacted = true;
      tables.push("contacts:social_identity");
    }
  }



  let transcriptsRedacted = 0;
  const { data: transcData, error: transcSelErr } = await db
    .from("messages")
    .select("id")
    .eq("organization_id", contact.organizationId)
    .eq("contact_id", contact.id)
    .eq("body", MENSAGEM_REDIGIDA)
    .not("media_derived_text", "is", null);
  if (transcSelErr) failures.push(`messages media_derived_text select: ${transcSelErr.message}`);

  const withTranscription = ((transcData ?? []) as { id: string }[]).length;
  if (withTranscription > 0) {
    const { error } = await db
      .from("messages")
      .update({ media_derived_text: null })
      .eq("organization_id", contact.organizationId)
      .eq("contact_id", contact.id)
      .eq("body", MENSAGEM_REDIGIDA)
      .not("media_derived_text", "is", null);
    if (error) failures.push(`messages media_derived_text: ${error.message}`);
    else {
      transcriptsRedacted = withTranscription;
      tables.push("messages:media_derived_text");
    }
  }

  return {
    leadsRedigidas: leadsRedacted,
    atividadesRedigidas: activitiesRedacted,
    memoriasRedigidas: memoriesRedacted,
    runsRedigidas: runsRedacted,
    estadosRedigidos: statesRedacted,
    socialIdentidadeRedigida: socialIdentityRedacted,
    transcricoesRedigidas: transcriptsRedacted,
    tabelas: tables,
    falhas: failures,
  };
}


export const MAX_CONTATOS_EXAMINADOS = 5000;


export const MAX_CONTATOS_POR_VARREDURA = 200;


export const CONTATOS_POR_BLOCO = 100;

export interface ContatoCompletado {
  contactId: string;
  organizationId: string;
  resultado: ResultadoDaRedacao;
}

export interface ResultadoDaVarredura {

  examinados: number;

  comResiduo: number;

  completados: ContatoCompletado[];

  temResto: boolean;
  falhas: string[];
}

/** Um contato tem resíduo se alguma lead, atividade, memória, run, estado, identidade social ou transcrição dele ainda não foi redigida. */
function idsWithResidue(argumentsLocal: {
  leads: { contact_id: string | null; title: string | null }[];
  atividades: { contact_id: string | null; payload: unknown }[];
  notas: { contact_id: string | null; headline: string; body: string }[];
  runs: { contact_id: string | null; tool_calls: unknown }[];
  estados: { contact_id: string | null; next_action: string | null; qualification: unknown }[];
  sociais: { id: string; social_identity: unknown }[];

  transcricoes: { contact_id: string | null }[];
}): Set<string> {
  const { leads, atividades: activities, notas: notes, runs, estados: states, sociais: social, transcricoes: transcripts } = argumentsLocal;
  const withResidue = new Set<string>();
  for (const l of leads) {
    if (l.contact_id && !jaRedigida(l.title)) withResidue.add(l.contact_id);
  }
  for (const a of activities) {
    if (a.contact_id && (a.payload as { redacted?: unknown } | null)?.redacted !== true) {
      withResidue.add(a.contact_id);
    }
  }
  for (const n of notes) {
    if (n.contact_id && (n.headline !== NOTA_REDIGIDA || n.body !== NOTA_REDIGIDA)) {
      withResidue.add(n.contact_id);
    }
  }
  for (const r of runs) {
    if (r.contact_id && toolCallsPendentes(r.tool_calls)) withResidue.add(r.contact_id);
  }
  for (const e of states) {
    if (e.contact_id && (e.next_action !== null || JSON.stringify(e.qualification) !== "{}")) {
      withResidue.add(e.contact_id);
    }
  }
  for (const s of social) {
    if (s.social_identity !== null && s.social_identity !== undefined) withResidue.add(s.id);
  }
  for (const m of transcripts) {
    if (m.contact_id) withResidue.add(m.contact_id);
  }
  return withResidue;
}


export async function varrerRedacoesIncompletas(
  db: ClienteDaCascata,
  limit: number = MAX_CONTATOS_POR_VARREDURA,
): Promise<ResultadoDaVarredura> {
  const empty = (failures: string[]): ResultadoDaVarredura => ({
    examinados: 0,
    comResiduo: 0,
    completados: [],
    temResto: false,
    falhas: failures,
  });

  const { data, error } = await db
    .from("contacts")
    .select("id, organization_id")
    .eq("is_anonymized", true)
    .limit(MAX_CONTATOS_EXAMINADOS);
  if (error) return empty([`contacts: ${error.message}`]);

  const contacts = (data ?? []) as { id: string; organization_id: string }[];
  const orgOf = new Map(contacts.map((c) => [c.id, c.organization_id]));
  const failures: string[] = [];
  const pendingItems: string[] = [];

  for (let i = 0; i < contacts.length; i += CONTATOS_POR_BLOCO) {
    const block = contacts.slice(i, i + CONTATOS_POR_BLOCO).map((c) => c.id);

    const { data: leads, error: leadErr } = await db
      .from("crm_leads")
      .select("contact_id, title")
      .in("contact_id", block);
    if (leadErr) failures.push(`crm_leads varredura: ${leadErr.message}`);

    const { data: activities, error: activityError } = await db
      .from("crm_lead_activities")
      .select("contact_id, payload")
      .in("contact_id", block);
    if (activityError) failures.push(`crm_lead_activities varredura: ${activityError.message}`);

    const { data: notes, error: noteErr } = await db
      .from("lead_notes")
      .select("contact_id, headline, body")
      .in("contact_id", block);
    if (noteErr) failures.push(`lead_notes varredura: ${noteErr.message}`);

    const { data: runs, error: runErr } = await db
      .from("ai_agent_runs")
      .select("contact_id, tool_calls")
      .in("contact_id", block);
    if (runErr) failures.push(`ai_agent_runs varredura: ${runErr.message}`);

    const { data: states, error: stateErr } = await db
      .from("lead_state")
      .select("contact_id, next_action, qualification")
      .in("contact_id", block);
    if (stateErr) failures.push(`lead_state varredura: ${stateErr.message}`);



    const { data: social, error: socialErr } = await db
      .from("contacts")
      .select("id, social_identity")
      .in("id", block);
    if (socialErr) failures.push(`contacts social_identity varredura: ${socialErr.message}`);



    const { data: transcripts, error: transcErr } = await db
      .from("messages")
      .select("contact_id")
      .in("contact_id", block)
      .eq("body", MENSAGEM_REDIGIDA)
      .not("media_derived_text", "is", null);
    if (transcErr) failures.push(`messages media_derived_text varredura: ${transcErr.message}`);

    const matches = idsWithResidue({
      leads: (leads ?? []) as { contact_id: string | null; title: string | null }[],
      atividades: (activities ?? []) as { contact_id: string | null; payload: unknown }[],
      notas: (notes ?? []) as { contact_id: string | null; headline: string; body: string }[],
      runs: (runs ?? []) as { contact_id: string | null; tool_calls: unknown }[],
      estados: (states ?? []) as {
        contact_id: string | null;
        next_action: string | null;
        qualification: unknown;
      }[],
      sociais: (social ?? []) as { id: string; social_identity: unknown }[],
      transcricoes: (transcripts ?? []) as { contact_id: string | null }[],
    });


    for (const id of matches) if (orgOf.has(id)) pendingItems.push(id);
  }

  const completed: ContatoCompletado[] = [];
  for (const id of pendingItems.slice(0, limit)) {
    const result = await completarRedacaoDoContato(db, {
      id,
      organizationId: orgOf.get(id) as string,
    });
    failures.push(...result.falhas);
    if (houveRedacao(result)) {
      completed.push({ contactId: id, organizationId: orgOf.get(id) as string, resultado: result });
    }
  }

  return {
    examinados: contacts.length,
    comResiduo: pendingItems.length,
    completados: completed,
    temResto: pendingItems.length > limit || contacts.length >= MAX_CONTATOS_EXAMINADOS,
    falhas: failures,
  };
}
