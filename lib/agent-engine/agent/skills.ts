
import { z } from 'zod';

import type { Queryable } from '../queue/queue';
import { countPayloadTokens, type LeadContextMessage } from '../edge/crm/get-lead-context';
import type { Logger } from '../obs/logger';


export const MAX_SKILL_BODY_LINES = 200;


export const skillMatcherSchema = z.strictObject({
  any_keywords: z.array(z.string().min(1).max(120)).min(1).max(50).optional(),
  probe_keywords: z.array(z.string().min(1).max(120)).max(50).optional(),

  any_tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
});
export type SkillMatcher = z.infer<typeof skillMatcherSchema>;

export interface SkillVersionRow {
  id: string;
  organization_id: string | null;
  name: string;
  description: string;
  body: string;
  matcher: SkillMatcher;
  created_at: Date;
}


export interface LoadedSkill {
  versionId: string;
  name: string;
  description: string;
  body: string;
  matcher: SkillMatcher;

  manifest: unknown[];

  daPlataforma?: true;
}

function countLines(content: string): number {
  const parts = content.split('\n');
  return parts[parts.length - 1] === '' ? parts.length - 1 : parts.length;
}


export function validateSkillBody(body: string): void {
  const lines = countLines(body);
  if (lines > MAX_SKILL_BODY_LINES) {
    throw new Error(
      `skill body with ${lines} lines exceeds the cap of ${MAX_SKILL_BODY_LINES} (rule 9) — split it into smaller skills`,
    );
  }
}


export async function insertSkillVersion(
  db: Queryable,
  input: {
    tenantId: string | null;
    name: string;
    description: string;
    body: string;
    matcher: SkillMatcher;
    manifest?: unknown[];
    forkedFromVersionId?: string | null;
  },
): Promise<SkillVersionRow> {
  if (input.name.trim() === '') {
    throw new Error('skill without name — the index needs a stable name');
  }
  if (input.description.trim() === '') {
    throw new Error('skill without description — the resident index needs the description');
  }
  validateSkillBody(input.body);
  const matcher = skillMatcherSchema.parse(input.matcher);
  const { rows } = await db.query<SkillVersionRow>(
    `insert into skill_versions (organization_id, name, description, body, matcher, manifest, forked_from_version_id)
     values ($1, $2, $3, $4, $5, $6, $7)
     returning *`,
    [
      input.tenantId,
      input.name,
      input.description,
      input.body,
      JSON.stringify(matcher),
      JSON.stringify(input.manifest ?? []),
      input.forkedFromVersionId ?? null,
    ],
  );
  const row = rows[0];
  if (row === undefined) {
    throw new Error('insert em skill_versions não devolveu linha');
  }
  return row;
}


export async function setSkillPointer(
  db: Queryable,
  input: { tenantId: string | null; name: string; versionId: string },
): Promise<void> {
  const conflict =
    input.tenantId === null
      ? '(name) where organization_id is null'
      : '(organization_id, name) where organization_id is not null';
  const { rowCount } = await db.query(
    `insert into skill_pointers (organization_id, name, version_id)
     select v.organization_id, v.name, v.id
     from skill_versions v
     where v.id = $1 and v.name = $2 and v.organization_id is not distinct from $3
     on conflict ${conflict} do update
       set version_id = excluded.version_id,
           updated_at = now()`,
    [input.versionId, input.name, input.tenantId],
  );
  if (rowCount === 0) {
    throw new Error('skill version not found for the scope (tenant/name) — pointer not moved');
  }
}


export async function loadSkills(db: Queryable, tenantId: string): Promise<LoadedSkill[]> {
  const { rows } = await db.query<{
    id: string;
    organization_id: string | null;
    name: string;
    description: string;
    body: string;
    matcher: SkillMatcher;
    manifest: unknown[];
  }>(
    `select v.id, v.organization_id, v.name, v.description, v.body, v.matcher, v.manifest
     from skill_pointers p
     join skill_versions v on v.id = p.version_id
     where p.organization_id is null or p.organization_id = $1`,
    [tenantId],
  );

  const byName = new Map<string, LoadedSkill>();
  for (const r of rows) {
    if (!byName.has(r.name) || r.organization_id !== null) {
      byName.set(r.name, {
        versionId: r.id,
        name: r.name,
        description: r.description,
        body: r.body,
        matcher: r.matcher,
        manifest: r.manifest ?? [],
        ...(r.organization_id === null ? { daPlataforma: true as const } : {}),
      });
    }
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}


export function renderSkillIndex(skills: readonly LoadedSkill[]): string {
  if (skills.length === 0) {
    return '';
  }
  return skills.map((s) => `- ${s.name}: ${s.description}`).join('\n');
}


export function skillsDoAgente(
  skills: readonly LoadedSkill[],
  names: readonly string[] | null,
): LoadedSkill[] {
  if (names === null) return [...skills];
  const selected = new Set(names);
  return skills.filter((k) => selected.has(k.name));
}


export function skillsPuxadasPeloRoteiro(
  fromOrganization: readonly LoadedSkill[],
  namesLocal: readonly string[],
  alreadyMatched: readonly LoadedSkill[],
): LoadedSkill[] {
  return namesLocal
    .map((nome) => fromOrganization.find((sk) => sk.name === nome))
    .filter((sk): sk is LoadedSkill => sk !== undefined)
    .filter((sk) => !alreadyMatched.some((m) => m.name === sk.name));
}


function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

export interface SkillMissCandidate {

  skill: string;
  reason: 'probe_matched_without_hard_match';
}


export type MotivoDoMatch = 'palavra' | 'etiqueta';


export function gatilhoDaAtivacao(reasonLocal: MotivoDoMatch | undefined): 'hard' | 'tag' {
  return reasonLocal === 'etiqueta' ? 'tag' : 'hard';
}

export interface SkillMatchResult {

  matched: LoadedSkill[];

  missCandidates: SkillMissCandidate[];

  motivos: ReadonlyMap<LoadedSkill, MotivoDoMatch>;
}


export function matchSkills(
  skills: readonly LoadedSkill[],
  signal: string,
  tags: readonly string[] = [],
): SkillMatchResult {
  const norm = normalize(signal);
  const hasText = norm.trim() !== '';
  const tagsLocal = new Set(tags.map((t) => normalize(t.trim())).filter((t) => t !== ''));
  const matched: LoadedSkill[] = [];
  const missCandidates: SkillMissCandidate[] = [];
  const reasons = new Map<LoadedSkill, MotivoDoMatch>();
  const hit = (keywords: readonly string[]): boolean => keywords.some((k) => norm.includes(normalize(k)));
  for (const skill of skills) {
    const byTag = (skill.matcher.any_tags ?? []).some((t) => tagsLocal.has(normalize(t.trim())));


    if (byTag || (hasText && hit(skill.matcher.any_keywords ?? []))) {
      matched.push(skill);

      reasons.set(skill, byTag ? 'etiqueta' : 'palavra');
    } else if (hasText && skill.matcher.probe_keywords !== undefined && hit(skill.matcher.probe_keywords)) {
      missCandidates.push({ skill: skill.name, reason: 'probe_matched_without_hard_match' });
    }
  }
  return { matched, missCandidates, motivos: reasons };
}


export function renderMatchedSkillBodies(matched: readonly LoadedSkill[]): string {
  if (matched.length === 0) {
    return '';
  }
  return [
    '## Situational skills active this turn (follow the playbook below)',
    ...matched.map((s) => `### ${s.name}\n${s.body}`),
  ].join('\n\n');
}


export function skillBlockTokens(block: string): number {
  return block === '' ? 0 : countPayloadTokens(block);
}


export function latestInboundSignal(messages: readonly LeadContextMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i];
    if (m !== undefined && m.direction === 'inbound') {
      return m.body;
    }
  }
  return '';
}


export function recentInboundSignal(
  messages: readonly LeadContextMessage[],
  window = 6,
): string {
  const inbounds: string[] = [];
  for (let i = messages.length - 1; i >= 0 && inbounds.length < window; i -= 1) {
    const m = messages[i];
    if (m !== undefined && m.direction === 'inbound' && m.body.trim() !== '') {
      inbounds.unshift(m.body);
    }
  }
  return inbounds.join(' \n ');
}

/**
 * Grava os near-misses como candidatos ao golden set (blueprint 3.3) — LINHA em
 * `golden_candidates` (migration 0428, issue #1695), não arquivo em disco:
 */
export async function recordSkillMissCandidates(
  db: Queryable,
  trace: {
    tenantId: string;
    leadId: string;
    jobId: string;
    candidates: readonly SkillMissCandidate[];
  },
  log: Logger,
): Promise<void> {
  if (trace.candidates.length === 0) {
    return;
  }
  try {
    for (const c of trace.candidates) {
      await db.query(
        `insert into public.golden_candidates
           (organization_id, lead_id, job_id, fonte, skill, motivo)
         values ($1, $2, $3, 'skill_match_miss', $4, $5)
         on conflict do nothing`,
        [trace.tenantId, trace.leadId, trace.jobId, c.skill, c.reason],
      );
    }
  } catch (error) {
    log.warn('candidato ao golden set não gravado (skill match miss)', {
      skills: trace.candidates.map((c) => c.skill),
      erro: error instanceof Error ? error.message : String(error),
    });
    return;
  }
  log.info('candidatos ao golden set registrados (skill match miss)', {
    count: trace.candidates.length,
    skills: trace.candidates.map((c) => c.skill),
  });
}
