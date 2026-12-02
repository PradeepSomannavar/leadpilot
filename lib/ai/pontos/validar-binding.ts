
import { PONTO_POR_ID } from "./registro";


export interface CapacidadeDoModelo {
  model_id: string;
  supports_tools: boolean;
  supports_vision: boolean;

  conhecido: boolean;
}

export type ResultadoDaValidacao =
  | { ok: true; avisos: string[] }
  | { ok: false; codigo: string; mensagem: string };


export function validarBinding(input: {
  pontoId: string;

  provider: string;
  modelo: CapacidadeDoModelo;
}): ResultadoDaValidacao {
  const point = PONTO_POR_ID.get(input.pontoId);
  if (point === undefined) {
    return {
      ok: false,
      codigo: "ponto_desconhecido",
      mensagem: `"${input.pontoId}" isn't a configurable system point.`,
    };
  }

  if (point.fixo !== undefined) {


    if (point.fixo.opcoes !== undefined) {
      const inMenu = point.fixo.opcoes.some(
        (o) => o.provider === input.provider && o.modelId === input.modelo.model_id,
      );
      if (!inMenu) {
        return {
          ok: false,
          codigo: "opcao_fora_do_menu",
          mensagem:
            `${point.rotulo} only accepts one of the services offered for this point: ${point.fixo.opcoes.map((o) => o.rotulo).join(", ")}.`,
        };
      }
      return { ok: true, avisos: [] };
    }
    return {
      ok: false,
      codigo: "ponto_fixo",
      mensagem: `${point.rotulo} doesn't accept a model change. ${point.fixo.razao}`,
    };
  }

  if (!input.modelo.conhecido) {
    return {
      ok: true,
      avisos: [
        `We couldn't check what "${input.modelo.model_id}" can do — it isn't in the catalog. If it's your own model or from your own endpoint, that's expected. It's worth testing the connection before relying on it.`,
      ],
    };
  }

  if (point.exige.tools === true && !input.modelo.supports_tools) {
    return {
      ok: false,
      codigo: "modelo_sem_ferramentas",

      mensagem:
        `"${input.modelo.model_id}" doesn't know how to use the CRM tools. In "${point.rotulo}" this means the agent would talk to the customer normally, but wouldn't create the lead or move the pipeline — and without any error showing on screen. Choose a model that supports tools.`,
    };
  }

  const warnings: string[] = [];
  if (point.exige.imagem === true && !input.modelo.supports_vision) {


    warnings.push(
      `"${input.modelo.model_id}" doesn't see images. In "${point.rotulo}", photos and receipts the customer sends will be ignored by the agent.`,
    );
  }

  return { ok: true, avisos: warnings };
}
