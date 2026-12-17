
import { canonicalPhoneBR } from "@/lib/channels/phone-variants";
import { parseDialablePhone } from "@/lib/messaging/contact-card";

import { AI_GATE_PRE_GO_LIVE, type AiAccessMode, canNumberTest } from "./pre-go-live";


export interface ChannelAiAccess {
  mode: AiAccessMode | null;
  testNumbersCount: number | null;
}

export type TestModeNotice =

  | { tipo: "nenhum" }
  /** Modo de teste sem NINGUÉM autorizado: a IA não responde a ninguém. */
  | { tipo: "lista_vazia" }
  /** Modo de teste com lista, e o número de quem testa está fora dela. */
  | { tipo: "numero_fora_da_lista"; numero: string };


function comparableNumber(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const text = raw.trim();
  if (text === "") return null;
  const digits = text.replace(/\D/g, "");
  const hasCountryCode = text.startsWith("+") || digits.length >= 12;
  if (!hasCountryCode) return null;
  const dialable = parseDialablePhone(text);
  if (dialable === null) return null;
  return canonicalPhoneBR(dialable);
}


export function isChannelInTestMode(access: ChannelAiAccess | null): boolean {
  return access !== null && access.mode === AI_GATE_PRE_GO_LIVE;
}


export function decideTestModeNotice(input: {
  acesso: ChannelAiAccess | null;
  /**
   * Os números autorizados, quando a tela TEM permissão para lê-los. Ausente ou
   * `null` = não lidos — aí não se afirma que o número está fora da lista.
   */
  numerosDeTeste?: readonly string[] | null;

  numeroEmTeste?: string | null;
}): TestModeNotice {
  const access = input.acesso;
  if (!access || access.mode === null || access.testNumbersCount === null) {
    return { tipo: "nenhum" };
  }


  if (access.mode !== AI_GATE_PRE_GO_LIVE) return { tipo: "nenhum" };

  if (access.testNumbersCount === 0) return { tipo: "lista_vazia" };

  const number = comparableNumber(input.numeroEmTeste);
  if (number === null) return { tipo: "nenhum" };

  const authorized = input.numerosDeTeste;
  if (!authorized || authorized.length === 0) return { tipo: "nenhum" };

  return canNumberTest(number, authorized)
    ? { tipo: "nenhum" }
    : { tipo: "numero_fora_da_lista", numero: number };
}
