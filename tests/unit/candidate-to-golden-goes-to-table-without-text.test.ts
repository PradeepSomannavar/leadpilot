import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { recordStageDivergenceCandidate } from '@/lib/agent-engine/agent/stage-classifier';
import { recordSkillMissCandidates } from '@/lib/agent-engine/agent/skills';
import type { Logger } from '@/lib/agent-engine/obs/logger';
import type { Queryable } from '@/lib/agent-engine/queue/queue';


const TEXT_OF_CUSTOMER =
  'Bom dia! Vocês fazem clareamento? Quanto custa? Me chama no (11) 98765-4321 ' +
  'ou no ana.souza@exemplo.com, meu cpf é 123.456.789-09.';

const CPF = '123.456.789-09';
const PHONE = '98765-4321';
const EMAIL = 'ana.souza@exemplo.com';
const BODY = 'clareamento';

const ORG = '0b1f7a2e-0000-4000-8000-000000000002';
const LEAD = '0b1f7a2e-0000-4000-8000-000000000003';
const JOB = '9f1b0c2e-0000-4000-8000-000000000001';

const silencioso = (): Logger =>
  ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }) as unknown as Logger;


function database(options: { falha?: Error } = {}): {
  db: Queryable;
  linhas: Array<{ sql: string; params: unknown[] }>;
} {
  const rows: Array<{ sql: string; params: unknown[] }> = [];
  const db = {
    async query(sql: string, values?: unknown[]) {
      if (options.falha) throw options.falha;
      rows.push({ sql, params: values ?? [] });
      return { rows: [], rowCount: 0 };
    },
  } as unknown as Queryable;
  return { db, linhas: rows };
}


function withoutTextOfCustomer(...pieces: unknown[]): void {
  const everything = JSON.stringify(pieces);
  expect(everything).not.toContain(CPF);
  expect(everything).not.toContain(PHONE);
  expect(everything).not.toContain(EMAIL);
  expect(everything).not.toContain(BODY);
  expect(everything).not.toContain(TEXT_OF_CUSTOMER);
}

describe('candidate for the golden set becomes a label line', () => {
  it('skill near-miss: one line per candidate, with pointers and label', async () => {
    const { db, linhas: rows } = database();
    const log = silencioso();

    await recordSkillMissCandidates(
      db,
      {
        tenantId: ORG,
        leadId: LEAD,
        jobId: JOB,
        candidates: [
          { skill: 'price_objection', reason: 'probe_matched_without_hard_match' },
          { skill: 'reativacao-d30', reason: 'probe_matched_without_hard_match' },
        ],
      },
      log,
    );

    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.sql).toMatch(/insert into public\.golden_candidates/);
      expect(row.sql).toContain("'skill_match_miss'");
      expect(row.sql).toContain('on conflict do nothing');
      expect(row.params.slice(0, 3)).toEqual([ORG, LEAD, JOB]);
    }
    expect(rows[0]!.params.slice(3)).toEqual([
      'price_objection',
      'probe_matched_without_hard_match',
    ]);
    expect(rows[1]!.params.slice(3)).toEqual([
      'reativacao-d30',
      'probe_matched_without_hard_match',
    ]);

    withoutTextOfCustomer(rows);

    expect(log.info).toHaveBeenCalledWith(
      'candidatos ao golden set registrados (skill match miss)',
      expect.objectContaining({ count: 2 }),
    );
    for (const [, args] of (log.info as ReturnType<typeof vi.fn>).mock.calls) {
      withoutTextOfCustomer(args);
    }
  });

  it('stage divergence: a line with the two labels and the pointers', async () => {
    const { db, linhas: rows } = database();
    const log = silencioso();

    await recordStageDivergenceCandidate(
      db,
      {
        tenantId: ORG,
        leadId: LEAD,
        jobId: JOB,
        divergence: { suggested: 'qualifying', confirmed: 'contacted' },
      },
      log,
    );

    expect(rows).toHaveLength(1);
    const [row] = rows;
    expect(row!.sql).toMatch(/insert into public\.golden_candidates/);
    expect(row!.sql).toContain("'stage_classifier_divergence'");
    expect(row!.sql).toContain('on conflict do nothing');
    expect(row!.params).toEqual([
      ORG,
      LEAD,
      JOB,
      'qualifying',
      'contacted',
    ]);
    withoutTextOfCustomer(row!.sql, row!.params);
    expect(log.info).toHaveBeenCalledWith(
      'candidato ao golden set registrado (divergência de estágio classificador×modelo)',
      { suggested: 'qualifying', confirmed: 'contacted' },
    );
  });

  it('without a candidate there is no line (no trip to the bank)', async () => {
    const { db, linhas: rows } = database();
    await recordSkillMissCandidates(
      db,
      { tenantId: ORG, leadId: LEAD, jobId: JOB, candidates: [] },
      silencioso(),
    );
    expect(rows).toHaveLength(0);
  });

  it('bank down: the candidate is lost, the shift is not', async () => {
    const { db } = database({ falha: new Error('connection refused') });
    const log = silencioso();

    await expect(
      recordSkillMissCandidates(
        db,
        {
          tenantId: ORG,
          leadId: LEAD,
          jobId: JOB,
          candidates: [{ skill: 'price_objection', reason: 'probe_matched_without_hard_match' }],
        },
        log,
      ),
    ).resolves.toBeUndefined();
    await expect(
      recordStageDivergenceCandidate(
        db,
        {
          tenantId: ORG,
          leadId: LEAD,
          jobId: JOB,
          divergence: { suggested: 'qualifying', confirmed: 'contacted' },
        },
        log,
      ),
    ).resolves.toBeUndefined();

    expect(log.warn).toHaveBeenCalledTimes(2);
    expect(log.error).not.toHaveBeenCalled();
    for (const [, args] of (log.warn as ReturnType<typeof vi.fn>).mock.calls) {
      withoutTextOfCustomer(args);
    }
  });

  it('the shift signal came from the signature of the TWO recorders', () => {


    const root = process.cwd();
    const sources = [
      path.join(root, 'lib/agent-engine/agent/skills.ts'),
      path.join(root, 'lib/agent-engine/agent/stage-classifier.ts'),
    ];
    for (const file of sources) {
      const code = readFileSync(file, 'utf8');
      const start = code.indexOf('export async function record');
      expect(start, `gravador não encontrado em ${file}`).toBeGreaterThan(0);
      const body = code.slice(start);
      expect(body).not.toMatch(/\bsignal\b/);
      expect(body).not.toMatch(/scrubMessage\(/);
      expect(body).not.toMatch(/writeFile|mkdir\(/);
      expect(body).toContain('golden_candidates');
    }
  });
});
