import type { Prospect } from "@/lib/prospecting/schema";


export const MOTIVOS_DE_EXCLUSAO = [
  "sem_nome",
  "sem_telefone",
  "telefone_invalido",
  "repetido_na_planilha",
  "contato_do_crm",
  "suprimido_lgpd",
] as const;

export type MotivoDeExclusao = (typeof MOTIVOS_DE_EXCLUSAO)[number];

export const TEXTO_DO_MOTIVO: Record<MotivoDeExclusao, string> = {
  sem_nome: "No company name.",
  sem_telefone: "No phone.",
  telefone_invalido: "Invalid phone number.",
  repetido_na_planilha: "Phone repeated in the spreadsheet.",
  contato_do_crm: "Already a CRM contact.",
  suprimido_lgpd: "Deleted at the data subject's request (LGPD).",
};

export interface LinhaExcluida {
  linha: number;
  telefone: string | null;
  codigo: MotivoDeExclusao;
  motivo: string;
  detalhe?: string;
}

export interface CandidatoNaPlanilha {
  linha: number;
  prospect: Prospect & { phone: string };
}

export interface LeituraComMotivos {
  candidatos: CandidatoNaPlanilha[];
  erros: LinhaExcluida[];
}

export interface FontesDaPrevia {
  contatos: ReadonlySet<string>;
  suprimidos: ReadonlySet<string>;
}

export interface PreviaDaImportacao {
  entram: CandidatoNaPlanilha[];
  fora: LinhaExcluida[];
  resumo: Record<MotivoDeExclusao, number>;
  total_linhas: number;
}

export function resumoVazio(): Record<MotivoDeExclusao, number> {
  return MOTIVOS_DE_EXCLUSAO.reduce(
    (acc, m) => ({ ...acc, [m]: 0 }),
    {} as Record<MotivoDeExclusao, number>,
  );
}

export function motivosDe(rows: LinhaExcluida[]): Record<MotivoDeExclusao, number> {
  const summary = resumoVazio();
  for (const l of rows) summary[l.codigo] += 1;
  return summary;
}

export function montarPrevia(
  spreadsheet: LeituraComMotivos,
  sources: FontesDaPrevia,
): PreviaDaImportacao {
  const enter: CandidatoNaPlanilha[] = [];
  const outside: LinhaExcluida[] = [...spreadsheet.erros];

  for (const candidate of spreadsheet.candidatos) {
    const phoneLocal = candidate.prospect.phone;
    if (sources.suprimidos.has(phoneLocal)) {
      outside.push({
        linha: candidate.linha,
        telefone: phoneLocal,
        codigo: "suprimido_lgpd",
        motivo: TEXTO_DO_MOTIVO.suprimido_lgpd,
      });
      continue;
    }
    if (sources.contatos.has(phoneLocal)) {
      outside.push({
        linha: candidate.linha,
        telefone: phoneLocal,
        codigo: "contato_do_crm",
        motivo: TEXTO_DO_MOTIVO.contato_do_crm,
      });
      continue;
    }
    enter.push(candidate);
  }

  outside.sort((a, b) => a.linha - b.linha);

  return {
    entram: enter,
    fora: outside,
    resumo: motivosDe(outside),
    total_linhas: enter.length + outside.length,
  };
}
