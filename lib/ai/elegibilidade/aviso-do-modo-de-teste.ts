/** A TELA DO AGENTE DIZ POR QUE A IA PUBLICADA NÃO RESPONDE (#3976). */
import { canonicalPhoneBR } from "@/lib/channels/phone-variants";
import { parseDialablePhone } from "@/lib/messaging/contact-card";

import { AI_GATE_PRE_GO_LIVE, type AiAccessMode, numeroPodeTestar } from "./pre-go-live";

/** O retrato do acesso da IA a UM canal, como a tela do agente o recebe. */
export interface AcessoDaAiDoCanal {
  mode: AiAccessMode | null;
  testNumbersCount: number | null;
}

export type AvisoDoModoDeTeste =
  /** Nada a dizer: canal aberto, número autorizado, ou estado não medido. */
  | { tipo: "nenhum" }
  /** Modo de teste sem NINGUÉM autorizado: a IA não responde a ninguém. */
  | { tipo: "lista_vazia" }
  /** Modo de teste com lista, e o número de quem testa está fora dela. */
  | { tipo: "numero_fora_da_lista"; numero: string };

/**
 * O número que a tela conhece, em forma comparável — ou `null` quando não dá
 * para comparar sem chutar.
 */
function numeroComparavel(bruto: string | null | undefined): string | null {
  if (!bruto) return null;
  const texto = bruto.trim();
  if (texto === "") return null;
  const digitos = texto.replace(/\D/g, "");
  const temDdi = texto.startsWith("+") || digitos.length >= 12;
  if (!temDdi) return null;
  const discavel = parseDialablePhone(texto);
  if (discavel === null) return null;
  return canonicalPhoneBR(discavel);
}

/** O canal está em modo de teste, com o estado MEDIDO. */
export function canalEmModoDeTeste(acesso: AcessoDaAiDoCanal | null): boolean {
  return acesso !== null && acesso.mode === AI_GATE_PRE_GO_LIVE;
}

/** A decisão, para um canal (e, quando conhecido, para o número em teste). */
export function decidirAvisoDoModoDeTeste(entrada: {
  acesso: AcessoDaAiDoCanal | null;
  /**
   * Os números autorizados, quando a tela TEM permissão para lê-los. Ausente ou
   * `null` = não lidos — aí não se afirma que o número está fora da lista.
   */
  numerosDeTeste?: readonly string[] | null;
  /** O número de quem está testando, quando a tela o conhece. */
  numeroEmTeste?: string | null;
}): AvisoDoModoDeTeste {
  const acesso = entrada.acesso;
  if (!acesso || acesso.mode === null || acesso.testNumbersCount === null) {
    return { tipo: "nenhum" };
  }
  // `allowlist` legado (autorização por origem) não é modo de teste: o gate
  // exige autorização positiva do contato, e a frase do aviso seria outra.
  if (acesso.mode !== AI_GATE_PRE_GO_LIVE) return { tipo: "nenhum" };

  if (acesso.testNumbersCount === 0) return { tipo: "lista_vazia" };

  const numero = numeroComparavel(entrada.numeroEmTeste);
  if (numero === null) return { tipo: "nenhum" };

  const autorizados = entrada.numerosDeTeste;
  if (!autorizados || autorizados.length === 0) return { tipo: "nenhum" };

  return numeroPodeTestar(numero, autorizados)
    ? { tipo: "nenhum" }
    : { tipo: "numero_fora_da_lista", numero };
}
