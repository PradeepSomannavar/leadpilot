
import type pg from 'pg';

import { traduzir } from '@/lib/i18n/dicionario';
import { normalizarIdioma } from '@/lib/i18n/idiomas';

import { insertInboxItem } from '../db/repository';
import { rescheduleJob, type JobRow, type Queryable } from './queue';


export const JANELA_DA_ESPERA_MS = 6 * 60 * 60_000;


export const PREFIXO_DA_ESPERA = 'waiting for AI provider credit: ';


export const TITULO_DO_AVISO = 'The AI is out of balance with the provider';

const WARNING_BODY =
  'Replies to clients are on hold. Top up the balance in the provider\'s account: they\'ll go out on their own once the balance is back, for up to 6 hours. After that, the conversation that wasn\'t answered appears here in the Notification center.';


const INSUFFICIENT_BALANCE_PHRASES: ReadonlyArray<{ padrao: RegExp; provedor: 'anthropic' | 'openai' }> = [
  { padrao: /credit balance is too low/i, provedor: 'anthropic' },


  { padrao: /insufficient_quota|exceeded your current quota|no credits remaining/i, provedor: 'openai' },
];


function messages(err: unknown): string[] {
  const output: string[] = [];
  let current: unknown = err;
  for (let i = 0; i < 4 && current !== undefined && current !== null; i += 1) {
    output.push(current instanceof Error ? current.message : String(current));
    current = typeof current === 'object' ? (current as { cause?: unknown }).cause : undefined;
  }
  return output;
}


export function provedorSemSaldo(err: unknown): 'anthropic' | 'openai' | null {
  for (const text of messages(err)) {
    for (const f of INSUFFICIENT_BALANCE_PHRASES) if (f.padrao.test(text)) return f.provedor;
  }
  return null;
}


export function deveEsperarSaldo(
  job: Pick<JobRow, 'created_at'>,
  err: unknown,
  now: number = Date.now(),
): boolean {
  if (provedorSemSaldo(err) === null) return false;
  return now - new Date(job.created_at).getTime() < JANELA_DA_ESPERA_MS;
}


export function intervaloDaEspera(job: Pick<JobRow, 'created_at'>, now: number = Date.now()): number {
  const waiting = now - new Date(job.created_at).getTime();
  return waiting < 30 * 60_000 ? 2 * 60_000 : 10 * 60_000;
}


export function esperouPorSaldo(job: Pick<JobRow, 'last_error'>): boolean {
  return job.last_error?.startsWith(PREFIXO_DA_ESPERA) ?? false;
}


export async function adiarAteORecarregar(
  db: Queryable,
  job: Pick<JobRow, 'id' | 'created_at'>,
  workerId: string,
  err: unknown,
  acquiredAt?: string,
  now: number = Date.now(),
): Promise<JobRow | null> {
  const reason = (messages(err)[0] ?? '').split('\n', 1)[0] ?? '';
  return rescheduleJob(db, job.id, workerId, {
    delayMs: intervaloDaEspera(job, now),
    reason: PREFIXO_DA_ESPERA + reason,
    acquiredAt,
  });
}


export async function jaNaoHaOQueResponder(
  db: Queryable,
  job: Pick<JobRow, 'kind' | 'organization_id' | 'payload'>,
): Promise<boolean> {
  if (job.kind !== 'inbound_turn') return false;
  const conversation = job.payload.conversation_id;
  if (typeof conversation !== 'string') return false;
  const { rows } = await db.query<{ respondida: boolean }>(
    `select (last_outbound_at is not null
             and (last_inbound_at is null or last_outbound_at >= last_inbound_at)) as respondida
       from conversations
      where id = $1 and organization_id = $2`,
    [conversation, job.organization_id],
  );
  return rows[0]?.respondida === true;
}

async function organizationLanguage(db: Queryable, orgId: string) {
  const { rows } = await db.query<{ locale: string | null }>(
    'select locale from organizations where id = $1',
    [orgId],
  );
  return normalizarIdioma(rows[0]?.locale ?? null);
}


export async function avisarFaltaDeSaldo(
  db: Pick<pg.Pool, 'query'>,
  orgId: string,
  err: unknown,
): Promise<void> {
  const provider = provedorSemSaldo(err);
  const language = await organizationLanguage(db, orgId);
  const { rows } = await db.query<{ id: string }>(
    `select id from ai_provider_credentials
      where organization_id = $1 and provider = $2 and is_active
      order by updated_at desc
      limit 1`,
    [orgId, provider],
  );
  const credential = rows[0]?.id;
  await insertInboxItem(
    db,
    orgId,
    {
      kind: 'other',
      severity: 'critical',
      title: traduzir(TITULO_DO_AVISO, language),
      body: `${traduzir(WARNING_BODY, language)}${provider ? `\n${traduzir('Provider', language)}: ${provider}` : ''}`,
      ...(credential ? { refKind: 'ai_provider_credential', refId: credential } : {}),
    },
    'kind_e_titulo',
  );
}


export async function encerrarAvisoDeFaltaDeSaldo(db: Queryable, orgId: string): Promise<number> {
  const language = await organizationLanguage(db, orgId);
  const { rowCount } = await db.query(
    `update agent_inbox_items
        set status = 'resolved', resolved_at = now()
      where organization_id = $1 and kind = 'other' and status = 'open' and title = $2`,
    [orgId, traduzir(TITULO_DO_AVISO, language)],
  );
  return rowCount ?? 0;
}
