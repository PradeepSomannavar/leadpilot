
export const SEM_GRUPO = "sem-grupo";

export interface AppointmentNoticeDraft {
  usaNumeroDoCaso: boolean;
  canal: string;
  telefone: string;
  grupo: string;
  ligado: boolean;
  lembrarAntes?: boolean;
}

export interface DraftCaseNotice {
  channel_session_id: string | null;
}

export function draftSenderConnection(
  draft: AppointmentNoticeDraft,
  caseNotice: DraftCaseNotice | null,
): string | null {
  if (draft.usaNumeroDoCaso && caseNotice !== null) return caseNotice.channel_session_id;
  return draft.canal || null;
}

export function changeNoticeDraft(
  previous: AppointmentNoticeDraft,
  change: Partial<AppointmentNoticeDraft>,
  caseNotice: DraftCaseNotice | null,
): AppointmentNoticeDraft {
  const next = { ...previous, ...change };
  const changedConnection =
    draftSenderConnection(previous, caseNotice) !==
    draftSenderConnection(next, caseNotice);
  return changedConnection ? { ...next, grupo: SEM_GRUPO } : next;
}

export function appearsToBeNonBrazilianNumber(phone: string, examplePhone: string): boolean {
  if (!examplePhone.startsWith("+55")) return false;
  const digits = phone.replace(/\D/g, "");
  return digits.length >= 2 && !digits.startsWith("55");
}

export type NoticeActivationRequirements = "conexao_e_numero" | "conexao" | "numero" | null;

export function missingNoticeActivationRequirements(facts: {
  usaNumeroDoCaso: boolean;
  conexaoOferecida: boolean;
  telefoneOk: boolean;
}): NoticeActivationRequirements {
  if (facts.usaNumeroDoCaso) return null;
  if (!facts.conexaoOferecida && !facts.telefoneOk) return "conexao_e_numero";
  if (!facts.conexaoOferecida) return "conexao";
  if (!facts.telefoneOk) return "numero";
  return null;
}
