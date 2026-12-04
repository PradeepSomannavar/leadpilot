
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
import { sanitizeTeamSummary } from "./sanitizar-resumo-para-a-equipe";


export interface SummaryLead {
  value_cents?: number | null;
  currency?: string | null;
}


export interface SummaryContact {
  name?: string | null;
  display_name?: string | null;
  phone_number?: string | null;
}

export interface SummaryInput {
  idioma: Idioma;

  regra: string;
  lead: SummaryLead;
  contato?: SummaryContact | null;

  pontuacao?: number | null;

  link?: string | null;
}


export function buildTeamSummary(entry: SummaryInput): string {
  const t = (text: string): string => traduzir(text, entry.idioma);
  const rows: string[] = [t("Lead summary for the team")];

  const rule = entry.regra.trim();
  if (rule !== "") rows.push(`${t("Rule")}: ${rule}`);
  rows.push("");



  const customer = sanitizarTextoDoLead(
    primeiroNome(nomeDoContato(entry.contato ?? null)),
    TETOS_DO_TEXTO_DO_LEAD.title,
  );
  const phone = entry.contato?.phone_number?.trim() ?? "";
  const value =
    typeof entry.lead.value_cents === "number" && entry.lead.value_cents > 0
      ? formatarMoeda(entry.lead.value_cents, (entry.lead.currency ?? "BRL").toUpperCase())
      : null;

  if (customer) rows.push(`${t("Client")}: ${customer}`);

  if (PHONE_REGEX.test(phone)) rows.push(`${t("Phone")}: ${phone}`);
  if (value) rows.push(`${t("Value")}: ${value}`);


  const score = entry.pontuacao;
  if (typeof score === "number" && Number.isFinite(score)) {
    rows.push(`${t("Score")}: ${Math.max(0, Math.min(100, Math.round(score)))}%`);
  }

  const body = sanitizeTeamSummary(rows.join("\n"), { marca: t("Automatic summary") });
  const link = entry.link?.trim() ?? "";
  return link === "" ? body : `${body}\n\n${t("Open deal")}: ${link}`;
}
