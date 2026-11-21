import {
  capacidadeEhConhecida,
  ehRoteador,
  modelCapabilities,
} from "@/lib/agent-engine/edge/llm/capabilities";

/** A CAPACIDADE QUE VALE — a mesma que o motor usa, para a tela e para o motor. */
export function enxergaImagem(input: {
  provider: string;
  modelId: string;
  /** O que a tabela `ai_models` diz. Manda no roteador; é reserva no resto. */
  doCatalogo?: boolean | null;
}): boolean {
  // Num roteador o catálogo é medida (sincronizada do provedor) e o registro é
  // palpite (o prefixo do fabricante).
  if (ehRoteador(input.provider) && typeof input.doCatalogo === "boolean") {
    return input.doCatalogo;
  }
  if (capacidadeEhConhecida(input.provider, input.modelId)) {
    return modelCapabilities(input.provider, input.modelId).image;
  }
  return input.doCatalogo ?? false;
}

/** A MESMA regra, para quem tem banco à mão — o motor. */
export async function visaoEmVigor(args: {
  provider: string;
  modelId: string;
  /** Só é chamado quando o provedor é roteador. */
  catalogo: () => Promise<boolean | null>;
}): Promise<{ enxerga: boolean; sabemos: boolean }> {
  if (!ehRoteador(args.provider)) {
    return {
      enxerga: enxergaImagem({ provider: args.provider, modelId: args.modelId }),
      sabemos: capacidadeEhConhecida(args.provider, args.modelId),
    };
  }
  let doCatalogo: boolean | null = null;
  try {
    doCatalogo = await args.catalogo();
  } catch {
    doCatalogo = null;
  }
  return {
    enxerga: enxergaImagem({ provider: args.provider, modelId: args.modelId, doCatalogo }),
    // Num roteador, o catálogo é a fonte que SABE — se ele tem linha para este
    // modelo, a resposta é conhecimento e não palpite.
    sabemos:
      typeof doCatalogo === "boolean" || capacidadeEhConhecida(args.provider, args.modelId),
  };
}
