
import { recusaRegistrada } from "@/lib/lgpd/recusa-registrada";

import type { CamposPersonalizados } from "./renderizador";
import type { MotivoDeExclusao, StatusDoDestinatario } from "./tipos";


export interface ContatoParaDecidir {
  contactId: string;
  telefone: string | null;

  email?: string | null;
  bloqueado: boolean;

  pessoal: boolean;
  anonimizado: boolean;

  recusouMarketing: boolean;
}


export type CanalDaAudiencia = "whatsapp" | "email";


const E164 = /^\+\d{8,15}$/;


const SENDING_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const EMAIL_LIMIT = 254;


export function normalizarEmail(raw: string | null | undefined): string {
  return (raw ?? "").trim().toLowerCase();
}


export function emailValido(email: string): boolean {
  return email.length <= EMAIL_LIMIT && SENDING_EMAIL.test(email);
}


export function motivoParaExcluir(
  c: ContatoParaDecidir,
  channel: CanalDaAudiencia = "whatsapp",
): MotivoDeExclusao | null {
  if (c.bloqueado) return "opt_out";
  if (c.pessoal) return "contato_pessoal";
  if (c.anonimizado) return "anonimizado";
  if (c.recusouMarketing) return "recusou_marketing";
  if (channel === "email") {
    const email = normalizarEmail(c.email);
    if (email === "") return "sem_email";
    if (!emailValido(email)) return "email_invalido";
    return null;
  }
  const phone = c.telefone?.trim() ?? "";
  if (phone === "") return "sem_telefone";
  if (!E164.test(phone)) return "telefone_invalido";
  return null;
}


export function statusDaSaida(reason: MotivoDeExclusao): StatusDoDestinatario {
  if (reason === "opt_out") return "opted_out";
  if (reason === "contato_pessoal") return "personal";
  return "skipped";
}


export interface CandidatoDaAudiencia extends ContatoParaDecidir {
  nome: string | null;

  lead?: CamposPersonalizados | null;
  contato?: CamposPersonalizados | null;
}

export interface LinhaClassificada {
  candidato: CandidatoDaAudiencia;
  elegivel: boolean;
  motivo: MotivoDeExclusao | null;

  corpo: string | null;
}

export interface ContextoDaClassificacao {

  excluidosAMao: ReadonlySet<string>;

  jaEmCampanha: ReadonlySet<string>;

  suprimidos: ReadonlySet<string>;

  hashDoEndereco: (address: string) => string;

  renderizar: (c: CandidatoDaAudiencia) => { texto: string; faltando: string[] };

  canal?: CanalDaAudiencia;
}


export function classificarAudiencia(
  candidates: readonly CandidatoDaAudiencia[],
  ctx: ContextoDaClassificacao,
): LinhaClassificada[] {
  const addressesSeen = new Set<string>();
  const output: LinhaClassificada[] = [];

  const channel = ctx.canal ?? "whatsapp";

  for (const candidate of candidates) {
    const remove = (reason: MotivoDeExclusao): void => {
      output.push({ candidato: candidate, elegivel: false, motivo: reason, corpo: null });
    };

    if (ctx.excluidosAMao.has(candidate.contactId)) {
      remove("excluido_manualmente");
      continue;
    }
    const personal = motivoParaExcluir(candidate, channel);
    if (personal) {
      remove(personal);
      continue;
    }
    if (ctx.jaEmCampanha.has(candidate.contactId)) {
      remove("ja_em_campanha");
      continue;
    }


    const address = channel === "email" ? normalizarEmail(candidate.email) : candidate.telefone!.trim();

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


export function contarExclusoes(
  rows: readonly LinhaClassificada[],
): Partial<Record<MotivoDeExclusao, number>> {
  const account: Partial<Record<MotivoDeExclusao, number>> = {};
  for (const row of rows) {
    if (row.motivo) account[row.motivo] = (account[row.motivo] ?? 0) + 1;
  }
  return account;
}


export function recusouMarketing(consent: unknown): boolean {

  return recusaRegistrada(consent, "marketing");
}


export function baseLegalValida(input: { baseLegal: string; liaRef: string | null }): boolean {
  if (input.baseLegal === "consent") return true;
  if (input.baseLegal === "legitimate_interest") return (input.liaRef?.trim() ?? "") !== "";
  return false;
}
