import {
  capacidadeEhConhecida,
  ehRoteador,
  modelCapabilities,
} from "@/lib/agent-engine/edge/llm/capabilities";


export function enxergaImagem(input: {
  provider: string;
  modelId: string;

  doCatalogo?: boolean | null;
}): boolean {


  if (ehRoteador(input.provider) && typeof input.doCatalogo === "boolean") {
    return input.doCatalogo;
  }
  if (capacidadeEhConhecida(input.provider, input.modelId)) {
    return modelCapabilities(input.provider, input.modelId).image;
  }
  return input.doCatalogo ?? false;
}


export async function visaoEmVigor(args: {
  provider: string;
  modelId: string;

  catalogo: () => Promise<boolean | null>;
}): Promise<{ enxerga: boolean; sabemos: boolean }> {
  if (!ehRoteador(args.provider)) {
    return {
      enxerga: enxergaImagem({ provider: args.provider, modelId: args.modelId }),
      sabemos: capacidadeEhConhecida(args.provider, args.modelId),
    };
  }
  let fromCatalog: boolean | null = null;
  try {
    fromCatalog = await args.catalogo();
  } catch {
    fromCatalog = null;
  }
  return {
    enxerga: enxergaImagem({ provider: args.provider, modelId: args.modelId, doCatalogo: fromCatalog }),


    sabemos:
      typeof fromCatalog === "boolean" || capacidadeEhConhecida(args.provider, args.modelId),
  };
}
