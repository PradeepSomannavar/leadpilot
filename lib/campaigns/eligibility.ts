
import { recordedRejection } from "@/lib/lgpd/rejection-recorded";

import type { CustomFields } from "./renderizador";
import type { ExclusionReason, RecipientStatus } from "./types";


export interface ContactForDecision {
  contactId: string;
  telefone: string | null;

  email?: string | null;
  bloqueado: boolean;

  pessoal: boolean;
  anonimizado: boolean;

  recusouMarketing: boolean;
}


export type AudienceChannel = "whatsapp" | "email";


const E164 = /^\+\d{8,15}$/;


const SENDING_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const EMAIL_LIMIT = 254;


export function normalizeEmail(raw: string | null | undefined): string {
  return (raw ?? "").trim().toLowerCase();
}


export function validEmail(email: string): boolean {
  return email.length <= EMAIL_LIMIT && SENDING_EMAIL.test(email);
}


export function exclusionReason(
  c: ContactForDecision,
  channel: AudienceChannel = "whatsapp",
): ExclusionReason | null {
  if (c.bloqueado) return "opt_out";
  if (c.pessoal) return "contato_pessoal";
  if (c.anonimizado) return "anonimizado";
  if (c.recusouMarketing) return "recusou_marketing";
  if (channel === "email") {
    const email = normalizeEmail(c.email);
    if (email === "") return "sem_email";
    if (!validEmail(email)) return "email_invalido";
    return null;
  }
  const phone = c.telefone?.trim() ?? "";
  if (phone === "") return "sem_telefone";
  if (!E164.test(phone)) return "telefone_invalido";
  return null;
}


export function exitStatus(reason: ExclusionReason): RecipientStatus {
  if (reason === "opt_out") return "opted_out";
  if (reason === "contato_pessoal") return "personal";
  return "skipped";
}


export interface AudienceCandidate extends ContactForDecision {
  nome: string | null;

  lead?: CustomFields | null;
  contato?: CustomFields | null;
}

export interface ClassifiedRow {
  candidato: AudienceCandidate;
  elegivel: boolean;
  motivo: ExclusionReason | null;

  corpo: string | null;
}

export interface ClassificationContext {

  excluidosAMao: ReadonlySet<string>;

  jaEmCampanha: ReadonlySet<string>;

  suprimidos: ReadonlySet<string>;

  hashDoEndereco: (address: string) => string;

  renderizar: (c: AudienceCandidate) => { texto: string; faltando: string[] };

  canal?: AudienceChannel;
}


export function classifyAudience(
  candidates: readonly AudienceCandidate[],
  ctx: ClassificationContext,
): ClassifiedRow[] {
  const addressesSeen = new Set<string>();
  const output: ClassifiedRow[] = [];

  const channel = ctx.canal ?? "whatsapp";

  for (const candidate of candidates) {
    const remove = (reason: ExclusionReason): void => {
      output.push({ candidato: candidate, elegivel: false, motivo: reason, corpo: null });
    };

    if (ctx.excluidosAMao.has(candidate.contactId)) {
      remove("excluido_manualmente");
      continue;
    }
    const personal = exclusionReason(candidate, channel);
    if (personal) {
      remove(personal);
      continue;
    }
    if (ctx.jaEmCampanha.has(candidate.contactId)) {
      remove("ja_em_campanha");
      continue;
    }


    const address = channel === "email" ? normalizeEmail(candidate.email) : candidate.telefone!.trim();

    if (channel === "whatsapp" && ctx.suprimidos.has(ctx.hashDoEndereco(address))) {
      remove("suprimido");
      continue;
    }
    if (addressesSeen.has(address)) {
      remove("duplicado");
      continue;
    }
    const { texto: text, faltando: missing } = ctx.renderizar(candidate);
    if (missing.length > 0) {
      remove("variavel_ausente");
      continue;
    }

    addressesSeen.add(address);
    output.push({ candidato: candidate, elegivel: true, motivo: null, corpo: text });
  }

  return output;
}


export function countExclusions(
  rows: readonly ClassifiedRow[],
): Partial<Record<ExclusionReason, number>> {
  const account: Partial<Record<ExclusionReason, number>> = {};
  for (const row of rows) {
    if (row.motivo) account[row.motivo] = (account[row.motivo] ?? 0) + 1;
  }
  return account;
}


export function optedOutOfMarketing(consent: unknown): boolean {

  return recordedRejection(consent, "marketing");
}


export function validLegalBasis(input: { baseLegal: string; liaRef: string | null }): boolean {
  if (input.baseLegal === "consent") return true;
  if (input.baseLegal === "legitimate_interest") return (input.liaRef?.trim() ?? "") !== "";
  return false;
}
