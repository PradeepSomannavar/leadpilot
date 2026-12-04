
export const SEM_GRUPO = "sem-grupo";

export interface RascunhoDoAvisoDeAgendamento {
  usaNumeroDoCaso: boolean;
  canal: string;
  telefone: string;
  grupo: string;
  ligado: boolean;
  lembrarAntes?: boolean;
}

export interface AvisoDeCasoDoRascunho {
  channel_session_id: string | null;
}

export function conexaoQueEnviaDoRascunho(
  draft: RascunhoDoAvisoDeAgendamento,
  caseNotice: AvisoDeCasoDoRascunho | null,
): string | null {
  if (draft.usaNumeroDoCaso && caseNotice !== null) return caseNotice.channel_session_id;
  return draft.canal || null;
}

export function mudarRascunhoDoAviso(
  previous: RascunhoDoAvisoDeAgendamento,
  change: Partial<RascunhoDoAvisoDeAgendamento>,
  caseNotice: AvisoDeCasoDoRascunho | null,
): RascunhoDoAvisoDeAgendamento {
  const next = { ...previous, ...change };
  const changedConnection =
    conexaoQueEnviaDoRascunho(previous, caseNotice) !==
    conexaoQueEnviaDoRascunho(next, caseNotice);
  return changedConnection ? { ...next, grupo: SEM_GRUPO } : next;
}

export function numeroPareceDeForaDoBrasil(phone: string, examplePhone: string): boolean {
  if (!examplePhone.startsWith("+55")) return false;
  const digits = phone.replace(/\D/g, "");
  return digits.length >= 2 && !digits.startsWith("55");
}

export type OQueFaltaParaLigar = "conexao_e_numero" | "conexao" | "numero" | null;

export function oQueFaltaParaLigar(facts: {
  usaNumeroDoCaso: boolean;
  conexaoOferecida: boolean;
  telefoneOk: boolean;
}): OQueFaltaParaLigar {
  if (facts.usaNumeroDoCaso) return null;
  if (!facts.conexaoOferecida && !facts.telefoneOk) return "conexao_e_numero";
  if (!facts.conexaoOferecida) return "conexao";
  if (!facts.telefoneOk) return "numero";
  return null;
}
