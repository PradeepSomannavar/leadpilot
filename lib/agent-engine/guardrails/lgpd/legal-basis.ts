
import type pg from 'pg';
import type { Logger } from '../../obs/logger';


export interface LegalBasis {
  /** hipótese derivada do `contacts.consent`; null = nenhuma. */
  basis: 'consent' | 'legitimate_interest' | null;

  legalBasisRef: string | null;
  /** consentimento de marketing efetivamente concedido (consent.marketing.granted_at no CRM). */
  consentGranted: boolean;

  dataOrigin: string | null;
}

/** O que o gate LGPD lê, montado de fonte confiável (CRM) fora da cadeia. */
export interface LgpdInput {
  isAnonymized: boolean;

  isProspecting: boolean;
  legalBasis: LegalBasis;
}

/** Há PROVA da base legal? (consent concedido OU LIA documentada). */
function hasProof(lb: LegalBasis): boolean {
  return (lb.basis === 'consent' && lb.consentGranted) || (lb.legalBasisRef !== null && lb.legalBasisRef.trim() !== '');
}

/** Base legal VÁLIDA para prospecção? consent concedido, OU legitimate_interest com LIA. */
export function isLegalBasisValid(lb: LegalBasis): boolean {
  if (lb.dataOrigin === 'import' && !hasProof(lb)) return false;
  if (lb.basis === 'consent') return lb.consentGranted;
  if (lb.basis === 'legitimate_interest') return lb.legalBasisRef !== null && lb.legalBasisRef.trim() !== '';
  return false;
}


export interface LgpdContactFields {
  source: string | null;
  consent: Record<string, unknown> | null;
  is_anonymized: boolean;
}

/** Leitura segura de um sub-objeto do jsonb `consent` (chave ausente/tipo errado → null). */
function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}


export function deriveLgpdFromContact(c: LgpdContactFields, isProspecting: boolean): LgpdInput {
  const consent = c.consent ?? {};
  const marketing = asRecord(consent.marketing);
  const consentGranted = typeof marketing?.granted_at === 'string' && marketing.granted_at.trim() !== '';
  const readBefore = asRecord(consent.legitimate_interest);
  const legalBasisRef = typeof readBefore?.ref === 'string' && readBefore.ref.trim() !== '' ? readBefore.ref : null;
  const basis = consentGranted ? 'consent' : legalBasisRef !== null ? 'legitimate_interest' : null;
  return {
    isAnonymized: c.is_anonymized === true,
    isProspecting,
    legalBasis: {
      basis,
      legalBasisRef,
      consentGranted,
      dataOrigin: c.source ?? null,
    },
  };
}

/**
 * Escala um veto de LGPD à inbox do RUNTIME (regra dura nº 13; tabela `agent_inbox_items`).
 * Dedup por episódio aberto (mesmo padrão do escalateJailbreakPromise/handoff):
 */
export async function escalateLgpdVeto(
  db: pg.Pool,
  input: { tenantId: string; leadId: string; code: string },
  log: Logger,
): Promise<void> {
  const isAnon = input.code === 'lgpd_anonymized';
  const title = isAnon
    ? 'Contato anonimizado — envio bloqueado por LGPD'
    : 'Legal basis missing/invalid — first touch blocked by LGPD';
  const body = isAnon
    ? "This lead's contact is anonymized in the CRM (anonymization is irreversible): no sending can go to them. Check the profile in the CRM — if it's a mistake, reverse the anonymization there."
    : "The first prospecting touch to this lead was blocked for lack of a valid legal basis (consent granted, or legitimate_interest with LIA; origin \"import\" requires proof). Record the legal basis in the CRM before prospecting this contact.";
  try {
    await db.query(
      `insert into agent_inbox_items (organization_id, kind, severity, title, body, ref_kind, ref_id)
       select $1, 'other', 'critical', $2, $3, 'lgpd_escalation', $4
       where not exists (
         select 1 from agent_inbox_items
         where organization_id = $1 and ref_kind = 'lgpd_escalation' and ref_id = $4 and status = 'open'
       )`,
      [input.tenantId, title, body, input.leadId],
    );
  } catch (err) {
    log.error('falha ao escalar veto de LGPD à inbox (segue: o gate já barrou o envio)', {
      code: input.code,
      error: err instanceof Error ? err.name : 'unknown',
    });
  }
}
