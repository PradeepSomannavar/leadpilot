/**
 * Tradução do resultado de `sendTemplate` para o que o MODELO lê.
 *
 * Separado da execução de propósito: é a peça que decide se o agente sai do buraco
 * ou entra em loop. Um erro que não diz o que fazer faz o modelo tentar de novo
 * igual — e o turno queima tentativas até morrer, deixando o lead sem resposta.
 *
 * Regra por trás de cada frase: **dizer se vale insistir**. Três desfechos, três
 * condutas diferentes:
 *   - `retriable: true`  → o modelo pode corrigir e chamar de novo (faltou valor)
 *   - `retriable: false` → nada que o modelo faça resolve; encerre e escale
 *   - sucesso            → pare de falar, a mensagem saiu
 */
import type { SendTemplateResult } from "./send-template";

export interface ToolOutcome {
  ok: boolean;
  /** Texto que volta ao modelo. Curto, e sempre com a conduta. */
  message: string;
  /** Vale o modelo chamar a ferramenta de novo neste turno? */
  retriable: boolean;
}

export function explainSendResult(r: SendTemplateResult): ToolOutcome {
  if (r.sent) {
    return {
      ok: true,
      // "Não escreva mais nada" é explícito: sem isso o modelo tende a emendar um
      // texto livre depois do template — que a janela fechada recusaria.
      message:
        "template sent to the contact. Don't write anything else this turn: outside the 24-hour window only a template is accepted, and the message already went out.",
      retriable: false,
    };
  }

  switch (r.reason) {
    case "missing_values":
      return {
        ok: false,
        message:
          `a value was missing for the parameter(s): ${r.missing.join(", ")}. Fill them all in and call the tool again.`,
        retriable: true,
      };
    case "stale":
      return {
        ok: false,
        message:
          "this template changed at Meta since it was configured and the saved parameters are no longer valid. Don't try another value — end the turn; a human needs to reconfigure it.",
        retriable: false,
      };
    case "missing":
      return {
        ok: false,
        message:
          "this template no longer exists in the WhatsApp account. End the turn without sending; a human needs to choose another.",
        retriable: false,
      };
    case "not_approved":
      return {
        ok: false,
        message:
          "this template isn't approved at Meta and can't be sent. End the turn; a human needs to resolve the approval.",
        retriable: false,
      };
    case "api_error":
      return {
        ok: false,
        // O código e o detalhe da Meta entram porque são o que um humano lendo o log
        // precisa para agir — mas a CONDUTA do modelo é a mesma: parar.
        message:
          `the channel refused the sending (${r.code ?? "sem código"}): ${r.message}. End the turn without trying again.`,
        retriable: false,
      };
  }
}
