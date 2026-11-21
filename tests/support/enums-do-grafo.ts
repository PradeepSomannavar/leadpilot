import { triggerConfigSchema } from "@/lib/followup/api-schemas";
import { flowNodeSchema } from "@/lib/followup/graph-schema";

export interface EnumDoGrafo {
  /** Onde ele mora, para a mensagem de falha apontar o dedo. */
  caminho: string;
  valores: string[];
}

/* eslint-disable @typescript-eslint/no-explicit-any -- ler o schema como DADO é
   o ponto: confiar no tipo exportado seria confiar justamente no que muda. */

export function enumsAlcancaveis(raiz: unknown, prefixo = ""): EnumDoGrafo[] {
  const achados: EnumDoGrafo[] = [];
  const vistos = new Set<unknown>();

  const desce = (no: any, caminho: string): void => {
    if (!no || typeof no !== "object" || vistos.has(no)) return;
    vistos.add(no);

    const def = no.def ?? no._def;
    if (Array.isArray(no.options) && no.options.every((o: unknown) => typeof o === "string")) {
      achados.push({ caminho, valores: no.options as string[] });
      return;
    }
    if (Array.isArray(no.options)) {
      no.options.forEach((membro: unknown, i: number) => desce(membro, `${caminho}|${i}`));
    }
    if (typeof no.unwrap === "function") desce(no.unwrap(), caminho);
    if (def?.innerType) desce(def.innerType, caminho);
    if (def?.element) desce(def.element, `${caminho}[]`);
    if (no.element) desce(no.element, `${caminho}[]`);
    const shape = no.shape ?? def?.shape;
    if (shape && typeof shape === "object") {
      for (const [chave, filho] of Object.entries(shape)) desce(filho, `${caminho}.${chave}`);
    }
  };

  desce(raiz, prefixo);
  return achados;
}

/* eslint-enable @typescript-eslint/no-explicit-any */

/** Todo enum do grafo de follow-up mais o do gatilho, com o caminho de origem. */
export function enumsDoFollowup(): EnumDoGrafo[] {
  return [...enumsAlcancaveis(flowNodeSchema, "flowNode"), ...enumsAlcancaveis(triggerConfigSchema, "trigger")];
}

export const VALORES_DE_WIRE_NA_TELA_PROIBIDOS = [
  ...new Set(enumsDoFollowup().flatMap((e) => e.valores)),
].filter((v) => v !== "custom" && v !== "contato");
