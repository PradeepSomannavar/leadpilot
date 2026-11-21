/** O RESUMO DO LEAD PARA A EQUIPE — função PURA, montada NO MOMENTO DO DISPARO. */
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";
import { primeiroNome } from "@/lib/escalacao/texto-do-aviso";
import { nomeDoContato } from "@/lib/contacts/rotulo-do-contato";
import {
  TETOS_DO_TEXTO_DO_LEAD,
  sanitizarTextoDoLead,
} from "@/lib/escalacao/sanitizar-texto-do-lead";
import { formatarMoeda } from "@/lib/propostas/moeda";
import { PHONE_REGEX } from "@/lib/schemas/contacts";
import { sanitizarResumoParaAEquipe } from "./sanitizar-resumo-para-a-equipe";

/** O que o motor já hidratou em `ctx.context` — só as colunas de forma fixa. */
export interface LeadDoResumo {
  value_cents?: number | null;
  currency?: string | null;
}

/** O contato do negócio, se houver. */
export interface ContatoDoResumo {
  name?: string | null;
  display_name?: string | null;
  phone_number?: string | null;
}

export interface EntradaDoResumo {
  idioma: Idioma;
  /** `rule.name` — o nome que o operador deu à regra que disparou. */
  regra: string;
  lead: LeadDoResumo;
  contato?: ContatoDoResumo | null;
  /** `crm_lead_scores.ai_probability` (0–100). Só o número: o motivo é texto livre. */
  pontuacao?: number | null;
  /** O atalho absoluto para a ficha, já montado pelo servidor; `null` sem URL pública. */
  link?: string | null;
}

/**
 * Monta o resumo. FUNÇÃO TOTAL: nunca lança, e o corpo nunca vem vazio (a
 * marca de resumo automático sempre resta).
 */
export function montarResumoParaAEquipe(entrada: EntradaDoResumo): string {
  const t = (texto: string): string => traduzir(texto, entrada.idioma);
  const linhas: string[] = [t("Lead summary for the team")];

  const regra = entrada.regra.trim();
  if (regra !== "") linhas.push(`${t("Rule")}: ${regra}`);
  linhas.push("");

  // O nome vem do WhatsApp do cliente (quem escreve é ele): mesma régua do
  // aviso de caso, senão um nome com link ou marcação imita linha do sistema.
  const cliente = sanitizarTextoDoLead(
    primeiroNome(nomeDoContato(entrada.contato ?? null)),
    TETOS_DO_TEXTO_DO_LEAD.title,
  );
  const telefone = entrada.contato?.phone_number?.trim() ?? "";
  const valor =
    typeof entrada.lead.value_cents === "number" && entrada.lead.value_cents > 0
      ? formatarMoeda(entrada.lead.value_cents, (entrada.lead.currency ?? "BRL").toUpperCase())
      : null;

  if (cliente) linhas.push(`${t("Client")}: ${cliente}`);
  // Mesma fronteira do CHECK `contacts_phone_e164_format`: fora dela, omite.
  if (PHONE_REGEX.test(telefone)) linhas.push(`${t("Phone")}: ${telefone}`);
  if (valor) linhas.push(`${t("Value")}: ${valor}`);

  // `0` é afirmação, não ausência: testar por truthiness esconderia o piso.
  const pontuacao = entrada.pontuacao;
  if (typeof pontuacao === "number" && Number.isFinite(pontuacao)) {
    linhas.push(`${t("Score")}: ${Math.max(0, Math.min(100, Math.round(pontuacao)))}%`);
  }

  const corpo = sanitizarResumoParaAEquipe(linhas.join("\n"), { marca: t("Automatic summary") });
  const link = entrada.link?.trim() ?? "";
  return link === "" ? corpo : `${corpo}\n\n${t("Open deal")}: ${link}`;
}
