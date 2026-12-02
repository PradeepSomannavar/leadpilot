import { triggerConfigSchema } from "@/lib/followup/api-schemas";
import { flowNodeSchema } from "@/lib/followup/graph-schema";

export interface EnumDoGrafo {

  caminho: string;
  valores: string[];
}

/* eslint-disable @typescript-eslint/no-explicit-any -- reading the schema as DATA is
   the point: trusting the exported type would trust exactly what changes. */

export function enumsAlcancaveis(root: unknown, prefix = ""): EnumDoGrafo[] {
  const achados: EnumDoGrafo[] = [];
  const seen = new Set<unknown>();

  const desce = (inValue: any, path: string): void => {
    if (!inValue || typeof inValue !== "object" || seen.has(inValue)) return;
    seen.add(inValue);

    const def = inValue.def ?? inValue._def;
    if (Array.isArray(inValue.options) && inValue.options.every((o: unknown) => typeof o === "string")) {
      achados.push({ caminho: path, valores: inValue.options as string[] });
      return;
    }
    if (Array.isArray(inValue.options)) {
      inValue.options.forEach((member: unknown, i: number) => desce(member, `${path}|${i}`));
    }
    if (typeof inValue.unwrap === "function") desce(inValue.unwrap(), path);
    if (def?.innerType) desce(def.innerType, path);
    if (def?.element) desce(def.element, `${path}[]`);
    if (inValue.element) desce(inValue.element, `${path}[]`);
    const shape = inValue.shape ?? def?.shape;
    if (shape && typeof shape === "object") {
      for (const [key, child] of Object.entries(shape)) desce(child, `${path}.${key}`);
    }
  };

  desce(root, prefix);
  return achados;
}

/* eslint-enable @typescript-eslint/no-explicit-any */


export function enumsDoFollowup(): EnumDoGrafo[] {
  return [...enumsAlcancaveis(flowNodeSchema, "flowNode"), ...enumsAlcancaveis(triggerConfigSchema, "trigger")];
}

export const VALORES_DE_WIRE_NA_TELA_PROIBIDOS = [
  ...new Set(enumsDoFollowup().flatMap((e) => e.valores)),
].filter((v) => v !== "custom" && v !== "contato");
