/** O QUE IMPEDE O OPERADOR DE CONFIGURAR UM PONTO PARA FALHAR. */
import { PONTO_POR_ID } from "./registro";

/** O que o catálogo sabe sobre o modelo escolhido. */
export interface CapacidadeDoModelo {
  model_id: string;
  supports_tools: boolean;
  supports_vision: boolean;
  /** `null` quando o modelo não está no catálogo — ver `motivoDesconhecido`. */
  conhecido: boolean;
}

export type ResultadoDaValidacao =
  | { ok: true; avisos: string[] }
  | { ok: false; codigo: string; mensagem: string };

/** Valida a escolha de um ponto contra o que o modelo sabe fazer. */
export function validarBinding(entrada: {
  pontoId: string;
  /** Precisa vir junto do model_id: um ponto fixo-com-opções só aceita o PAR. */
  provider: string;
  modelo: CapacidadeDoModelo;
}): ResultadoDaValidacao {
  const ponto = PONTO_POR_ID.get(entrada.pontoId);
  if (ponto === undefined) {
    return {
      ok: false,
      codigo: "ponto_desconhecido",
      mensagem: `"${entrada.pontoId}" isn't a configurable system point.`,
    };
  }

  if (ponto.fixo !== undefined) {
    // Ponto fixo COM menu: não é a catraca de ferramentas/visão abaixo (que
    // pressupõe modelo de CONVERSA) — é "este par está no menu, ou não está".
    if (ponto.fixo.opcoes !== undefined) {
      const noMenu = ponto.fixo.opcoes.some(
        (o) => o.provider === entrada.provider && o.modelId === entrada.modelo.model_id,
      );
      if (!noMenu) {
        return {
          ok: false,
          codigo: "opcao_fora_do_menu",
          mensagem:
            `${ponto.rotulo} only accepts one of the services offered for this point: ${ponto.fixo.opcoes.map((o) => o.rotulo).join(", ")}.`,
        };
      }
      return { ok: true, avisos: [] };
    }
    return {
      ok: false,
      codigo: "ponto_fixo",
      mensagem: `${ponto.rotulo} doesn't accept a model change. ${ponto.fixo.razao}`,
    };
  }

  if (!entrada.modelo.conhecido) {
    return {
      ok: true,
      avisos: [
        `We couldn't check what "${entrada.modelo.model_id}" can do — it isn't in the catalog. If it's your own model or from your own endpoint, that's expected. It's worth testing the connection before relying on it.`,
      ],
    };
  }

  if (ponto.exige.tools === true && !entrada.modelo.supports_tools) {
    return {
      ok: false,
      codigo: "modelo_sem_ferramentas",
      // A mensagem descreve a CONSEQUÊNCIA, não a limitação técnica.
      mensagem:
        `"${entrada.modelo.model_id}" doesn't know how to use the CRM tools. In "${ponto.rotulo}" this means the agent would talk to the customer normally, but wouldn't create the lead or move the pipeline — and without any error showing on screen. Choose a model that supports tools.`,
    };
  }

  const avisos: string[] = [];
  if (ponto.exige.imagem === true && !entrada.modelo.supports_vision) {
    // AVISO, não recusa: `agent_turn` exige imagem para ler o print que o
    // cliente manda, mas um agente que só lê texto ainda atende — mal, e o …
    avisos.push(
      `"${entrada.modelo.model_id}" doesn't see images. In "${ponto.rotulo}", photos and receipts the customer sends will be ignored by the agent.`,
    );
  }

  return { ok: true, avisos };
}
