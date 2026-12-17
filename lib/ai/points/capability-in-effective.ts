import {
  isKnownCapability,
  isRouter,
  modelCapabilities,
} from "@/lib/agent-engine/edge/llm/capabilities";


export function supportsImages(input: {
  provider: string;
  modelId: string;

  doCatalogo?: boolean | null;
}): boolean {


  if (isRouter(input.provider) && typeof input.doCatalogo === "boolean") {
    return input.doCatalogo;
  }
  if (isKnownCapability(input.provider, input.modelId)) {
    return modelCapabilities(input.provider, input.modelId).image;
  }
  return input.doCatalogo ?? false;
}


export async function effectiveVision(args: {
  provider: string;
  modelId: string;

  catalogo: () => Promise<boolean | null>;
}): Promise<{ enxerga: boolean; sabemos: boolean }> {
  if (!isRouter(args.provider)) {
    return {
      enxerga: supportsImages({ provider: args.provider, modelId: args.modelId }),
      sabemos: isKnownCapability(args.provider, args.modelId),
    };
  }
  let fromCatalog: boolean | null = null;
  try {
    fromCatalog = await args.catalogo();
  } catch {
    fromCatalog = null;
  }
  return {
    enxerga: supportsImages({ provider: args.provider, modelId: args.modelId, doCatalogo: fromCatalog }),


    sabemos:
      typeof fromCatalog === "boolean" || isKnownCapability(args.provider, args.modelId),
  };
}
