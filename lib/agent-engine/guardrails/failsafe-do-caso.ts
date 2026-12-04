
import { detectHumanHandoffRequest } from "../agent/human-handoff";

import { detectHumanHandoffPromise } from "./human-promise";


export interface FailsafeConversationMessage {
  direction: string;
  body: string;
}

export interface CaseFailsafeInput {

  mensagens: readonly FailsafeConversationMessage[];

  corpo: string;

  alvosExtras?: readonly string[];
}


const PERSON_SIGNAL =
  /\b(?:humano|humana|humanos|humanas|pessoa|pessoas|gente|alguem|ninguem|atendente|atendentes|gerente|gerentes|supervisor|supervisora|responsavel|responsaveis|setor|setores|departamento|equipe|equipes|time|times|consultor|consultora|vendedor|vendedora|representante|representantes|especialista|especialistas|operador|operadora|chefe|dono|dona|procon|advogado|advogada)\b/;


function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/gu, "");
}


export function hasHumanSignalInMessage(message: string): boolean {
  if (message.trim() === "") return false;
  if (detectHumanHandoffRequest(message)) return true;
  return PERSON_SIGNAL.test(normalize(message));
}


export function shouldOpenFailsafeCase(input: CaseFailsafeInput): boolean {
  const customerRequest = input.mensagens.some(
    (m) => m.direction === "inbound" && hasHumanSignalInMessage(m.body),
  );
  if (customerRequest) return true;
  return detectHumanHandoffPromise(input.corpo, input.alvosExtras);
}
