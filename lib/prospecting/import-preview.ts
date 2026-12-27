import type { Prospect } from "@/lib/prospecting/schema";


export const EXCLUSION_REASONS = [
  "sem_nome",
  "sem_telefone",
  "telefone_invalido",
  "repetido_na_planilha",
  "contato_do_crm",
  "suprimido_lgpd",
] as const;

export type ExclusionReason = (typeof EXCLUSION_REASONS)[number];

export const REASON_TEXT: Record<ExclusionReason, string> = {
  sem_nome: "No company name.",
  sem_telefone: "No phone.",
  telefone_invalido: "Invalid phone number.",
  repetido_na_planilha: "Phone repeated in the spreadsheet.",
  contato_do_crm: "Already a CRM contact.",
  suprimido_lgpd: "Deleted at the data subject's request (LGPD).",
};

export interface ExcludedRow {
  linha: number;
  telefone: string | null;
  codigo: ExclusionReason;
  motivo: string;
  detalhe?: string;
}

export interface SpreadsheetCandidate {
  linha: number;
  prospect: Prospect & { phone: string };
}

export interface ReadWithReasons {
  candidatos: SpreadsheetCandidate[];
  erros: ExcludedRow[];
}

export interface PreviewSources {
  contatos: ReadonlySet<string>;
  suprimidos: ReadonlySet<string>;
}

export interface ImportPreview {
  entram: SpreadsheetCandidate[];
  fora: ExcludedRow[];
  resumo: Record<ExclusionReason, number>;
  total_linhas: number;
}

export function emptySummary(): Record<ExclusionReason, number> {
  return EXCLUSION_REASONS.reduce(
    (acc, m) => ({ ...acc, [m]: 0 }),
    {} as Record<ExclusionReason, number>,
  );
}

export function countReasons(rows: ExcludedRow[]): Record<ExclusionReason, number> {
  const summary = emptySummary();
  for (const l of rows) summary[l.codigo] += 1;
  return summary;
}

export function buildPreview(
  spreadsheet: ReadWithReasons,
  sources: PreviewSources,
): ImportPreview {
  const enter: SpreadsheetCandidate[] = [];
  const outside: ExcludedRow[] = [...spreadsheet.erros];

  for (const candidate of spreadsheet.candidatos) {
    const phoneLocal = candidate.prospect.phone;
    if (sources.suprimidos.has(phoneLocal)) {
      outside.push({
        linha: candidate.linha,
        telefone: phoneLocal,
        codigo: "suprimido_lgpd",
        motivo: REASON_TEXT.suprimido_lgpd,
      });
      continue;
    }
    if (sources.contatos.has(phoneLocal)) {
      outside.push({
        linha: candidate.linha,
        telefone: phoneLocal,
        codigo: "contato_do_crm",
        motivo: REASON_TEXT.contato_do_crm,
      });
      continue;
    }
    enter.push(candidate);
  }

  outside.sort((a, b) => a.linha - b.linha);

  return {
    entram: enter,
    fora: outside,
    resumo: countReasons(outside),
    total_linhas: enter.length + outside.length,
  };
}
