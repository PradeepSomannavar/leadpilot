/** Quem PODE receber — puro, sem banco e sem rede. */
import { recusaRegistrada } from "@/lib/lgpd/recusa-registrada";

import type { CamposPersonalizados } from "./renderizador";
import type { MotivoDeExclusao, StatusDoDestinatario } from "./tipos";

/** O que se sabe do destinatário na hora de decidir. Nada além disto importa. */
export interface ContatoParaDecidir {
  contactId: string;
  telefone: string | null;
  /** `contacts.email` (único por organização). Só o canal de e-mail o usa; */
  email?: string | null;
  bloqueado: boolean;
  /** `contacts.is_personal` (spec 21): fora da operação, nada sai para ele. */
  pessoal: boolean;
  anonimizado: boolean;
  /** `consent.marketing.declined_at` — recusa REGISTRADA, diferente de ausência. */
  recusouMarketing: boolean;
}

/**
 * Por onde a audiência fala. O RECORTE é o mesmo; o que muda é o endereço que
 * precisa existir — telefone para WhatsApp, e-mail para e-mail (#3441).
 */
export type CanalDaAudiencia = "whatsapp" | "email";

/** O telefone que o canal aceita: E.164 com `+`, o mesmo CHECK de `contacts.phone_number`. */
const E164 = /^\+\d{8,15}$/;

/** O e-mail que o envio aceita: uma @ e um domínio com ponto e TLD. */
const EMAIL_DE_ENVIO = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const TETO_DO_EMAIL = 254;

/** O endereço de e-mail pronto para envio e para a unicidade: `trim` + minúsculas. */
export function normalizarEmail(bruto: string | null | undefined): string {
  return (bruto ?? "").trim().toLowerCase();
}

/** Este endereço serve para envio? Vazio não é inválido: é ausente (`sem_email`). */
export function emailValido(email: string): boolean {
  return email.length <= TETO_DO_EMAIL && EMAIL_DE_ENVIO.test(email);
}

/** Este contato pode receber? `null` = pode. */
export function motivoParaExcluir(
  c: ContatoParaDecidir,
  canal: CanalDaAudiencia = "whatsapp",
): MotivoDeExclusao | null {
  if (c.bloqueado) return "opt_out";
  if (c.pessoal) return "contato_pessoal";
  if (c.anonimizado) return "anonimizado";
  if (c.recusouMarketing) return "recusou_marketing";
  if (canal === "email") {
    const email = normalizarEmail(c.email);
    if (email === "") return "sem_email";
    if (!emailValido(email)) return "email_invalido";
    return null;
  }
  const telefone = c.telefone?.trim() ?? "";
  if (telefone === "") return "sem_telefone";
  if (!E164.test(telefone)) return "telefone_invalido";
  return null;
}

/**
 * O status de quem a rodada tira da fila. Pessoal tem saída própria (spec 21,
 * D7): nunca `opted_out`, que inflaria "pediu para parar" com quem nunca pediu.
 */
export function statusDaSaida(motivo: MotivoDeExclusao): StatusDoDestinatario {
  if (motivo === "opt_out") return "opted_out";
  if (motivo === "contato_pessoal") return "personal";
  return "skipped";
}

/** Um candidato do recorte, já lido do banco. */
export interface CandidatoDaAudiencia extends ContatoParaDecidir {
  nome: string | null;
  /**
   * Campos personalizados que o TEXTO usa — `{{lead.gancho}}`,
   * `{{contato.link_previa}}`.
   */
  lead?: CamposPersonalizados | null;
  contato?: CamposPersonalizados | null;
}

export interface LinhaClassificada {
  candidato: CandidatoDaAudiencia;
  elegivel: boolean;
  motivo: MotivoDeExclusao | null;
  /** O texto final — só existe para quem é elegível. */
  corpo: string | null;
}

export interface ContextoDaClassificacao {
  /** Contatos que o operador tirou à mão desta campanha. */
  excluidosAMao: ReadonlySet<string>;
  /** Contatos já comprometidos com outra campanha não concluída. */
  jaEmCampanha: ReadonlySet<string>;
  /**
   * Hashes da lista de exclusão da operação (migration 0376). Decisão de quem
   * opera, diferente do opt-out: aqui não se silencia o atendimento.
   */
  suprimidos: ReadonlySet<string>;
  /** O hash de um endereço — injetado para esta função continuar pura. */
  hashDoEndereco: (endereco: string) => string;
  /** Renderiza o texto e diz o que faltou. Injetado para esta função ficar pura. */
  renderizar: (c: CandidatoDaAudiencia) => { texto: string; faltando: string[] };
  /**
   * Por onde esta audiência fala. Omitido = WhatsApp, que é tudo o que existia
   * antes do canal de e-mail (#3441) e o que o despacho continua perguntando.
   */
  canal?: CanalDaAudiencia;
}

/**
 * Classifica a lista inteira — é aqui que moram os dois vetos que não cabem numa
 * pessoa isolada: DUPLICADO (dois cadastros, um telefone) e JÁ EM CAMPANHA.
 */
export function classificarAudiencia(
  candidatos: readonly CandidatoDaAudiencia[],
  ctx: ContextoDaClassificacao,
): LinhaClassificada[] {
  const enderecosVistos = new Set<string>();
  const saida: LinhaClassificada[] = [];

  const canal = ctx.canal ?? "whatsapp";

  for (const candidato of candidatos) {
    const excluir = (motivo: MotivoDeExclusao): void => {
      saida.push({ candidato, elegivel: false, motivo, corpo: null });
    };

    if (ctx.excluidosAMao.has(candidato.contactId)) {
      excluir("excluido_manualmente");
      continue;
    }
    const pessoal = motivoParaExcluir(candidato, canal);
    if (pessoal) {
      excluir(pessoal);
      continue;
    }
    if (ctx.jaEmCampanha.has(candidato.contactId)) {
      excluir("ja_em_campanha");
      continue;
    }
    // O endereço é o do CANAL: telefone no WhatsApp, e-mail (normalizado) no
    // e-mail.
    const endereco = canal === "email" ? normalizarEmail(candidato.email) : candidato.telefone!.trim();
    // A lista de supressão da operação guarda HASH DE TELEFONE (migration 0376):
    if (canal === "whatsapp" && ctx.suprimidos.has(ctx.hashDoEndereco(endereco))) {
      excluir("suprimido");
      continue;
    }
    if (enderecosVistos.has(endereco)) {
      excluir("duplicado");
      continue;
    }
    const { texto, faltando } = ctx.renderizar(candidato);
    if (faltando.length > 0) {
      excluir("variavel_ausente");
      continue;
    }

    enderecosVistos.add(endereco);
    saida.push({ candidato, elegivel: true, motivo: null, corpo: texto });
  }

  return saida;
}

/** Contagem por motivo, para a prévia. */
export function contarExclusoes(
  linhas: readonly LinhaClassificada[],
): Partial<Record<MotivoDeExclusao, number>> {
  const conta: Partial<Record<MotivoDeExclusao, number>> = {};
  for (const linha of linhas) {
    if (linha.motivo) conta[linha.motivo] = (conta[linha.motivo] ?? 0) + 1;
  }
  return conta;
}

/** Lê `contacts.consent` sem confiar no shape — é jsonb livre. */
export function recusouMarketing(consent: unknown): boolean {
  // Nos dois formatos, `declined_at` da captação e `granted: false` da ficha.
  return recusaRegistrada(consent, "marketing");
}

/** A base legal declarada basta para um primeiro toque frio? */
export function baseLegalValida(input: { baseLegal: string; liaRef: string | null }): boolean {
  if (input.baseLegal === "consent") return true;
  if (input.baseLegal === "legitimate_interest") return (input.liaRef?.trim() ?? "") !== "";
  return false;
}
