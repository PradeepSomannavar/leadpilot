/** Memória Geral da Org (Fase 1 do épico harness — spec 2026-07-23). */
import type pg from 'pg';

import { dataIsoNoFuso } from '@/lib/propostas/data-no-fuso';
import { fusoUtilizavel } from '@/lib/tempo/fusos';

export interface OrgMemoryEntry {
  id: string;
  title: string;
  body: string;
  /** `YYYY-MM-DD` no fuso da organização; `null` = sem prazo. */
  valid_until: string | null;
  /** Quem escreveu: `manual`, `flywheel` (aprovado por pessoa) ou `agent` (a própria IA). */
  source?: string;
}

export interface LoadedOrgMemory {
  content: string | null;
  entries: OrgMemoryEntry[];
}

/**
 * A entrada vale no próprio dia do prazo e depois dele: `valid_until` é o
 * ÚLTIMO dia válido.
 */
export function entradaVigente(entry: { valid_until: string | null }, hoje: string): boolean {
  return entry.valid_until === null || entry.valid_until >= hoje;
}

export function entradasVigentes<T extends { valid_until: string | null }>(
  entries: readonly T[],
  hoje: string,
): T[] {
  return entries.filter((entry) => entradaVigente(entry, hoje));
}

export async function loadOrgMemory(
  db: pg.Pool,
  tenantId: string,
  deps: { agora?: Date } = {},
): Promise<LoadedOrgMemory> {
  const { rows: docRows } = await db.query<{ content: string }>(
    `select v.content
     from org_memory_pointers p join org_memory_versions v on v.id = p.version_id
     where p.organization_id = $1`,
    [tenantId],
  );
  // O fuso vem na MESMA consulta (é a organização da entrada): uma ida ao banco
  // a menos por turno, e a data sai em TEXTO — o driver converte `date` em …
  const { rows: entryRows } = await db.query<OrgMemoryEntry & { fuso: string | null }>(
    `select e.id, e.title, e.body, e.source,
            to_char(e.valid_until, 'YYYY-MM-DD') as valid_until,
            o.timezone as fuso
       from org_memory_entries e
       join organizations o on o.id = e.organization_id
      where e.organization_id = $1 and e.status = 'active'
      order by e.created_at asc, e.id asc`,
    [tenantId],
  );
  const hoje = dataIsoNoFuso(deps.agora ?? new Date(), fusoUtilizavel(entryRows[0]?.fuso));
  const entries = entradasVigentes(entryRows, hoje).map(({ fuso: _fuso, ...entry }) => entry);
  return { content: docRows[0]?.content ?? null, entries };
}

/**
 * Só as entradas que uma PESSOA escreveu ou aprovou. O lastro comercial
 * (`guardrails/lastro-comercial.ts`) não aceita como registro da empresa o que o …
 */
export function memoriaEscritaPorPessoas(mem: LoadedOrgMemory): LoadedOrgMemory {
  return { ...mem, entries: mem.entries.filter((e) => e.source === 'manual' || e.source === 'flywheel') };
}

/** Bloco do prefixo estável — '' quando a org não tem memória (zero custo). */
export function renderOrgMemory(mem: LoadedOrgMemory): string {
  if (mem.content === null && mem.entries.length === 0) return '';
  const parts: string[] = ['=== organization memory (rules and learnings — they apply to EVERY conversation) ==='];
  if (mem.content !== null) parts.push(mem.content.trim());
  if (mem.entries.length > 0) {
    parts.push('--- aprendizados ---');
    for (const e of mem.entries) parts.push(`- ${e.title}: ${e.body}`);
  }
  return parts.join('\n');
}

/** Ordem canônica do prefixo: playbook → memória da org → índice de skills. */
export function composeSystemPrompt(input: {
  playbookPrompt: string;
  orgMemoryBlock: string;
  skillIndex: string;
}): string {
  const blocks = [input.playbookPrompt];
  if (input.orgMemoryBlock !== '') blocks.push(input.orgMemoryBlock);
  if (input.skillIndex !== '') {
    blocks.push(
      `=== skills (index — the body loads in the turn when the situation triggers it) ===
${input.skillIndex}`,
    );
  }
  return blocks.join('\n\n');
}
