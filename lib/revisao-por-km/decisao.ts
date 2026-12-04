import {
  type ConfigDeRevisaoPorKm,
  type ResultadoDaProjecao,
  configuracaoDeRevisaoPorKm,
  projetarProximaRevisao,
} from "@/lib/revisao-por-km/conta";

export type ResultadoDaArmacao =
  | { status: "armada"; data: string; dia_do_aviso: string; campo: string; projecao: Extract<ResultadoDaProjecao, { status: "projetada" }> }
  | { status: "nenhuma_escrita"; motivo: "ja_gravada" | "km_sem_avanco" | "sem_km" | "sem_data_de_retirada" | "sem_ritmo" | "sem_configuracao" | "configuracao_invalida" | "modulo_desligado"; detalhe?: string }
  | { status: "falhou"; motivo: "gravacao_recusada" | "gravacao_falhou"; detalhe?: string };

export interface ContextoDaArmacao {
  settings: Record<string, unknown> | null;
  campos: Record<string, unknown>;
  camposAnteriores?: Record<string, unknown>;
  hoje: string;
}

export function mexeuNaQuilometragem(
  config: ConfigDeRevisaoPorKm,
  previousItems: Record<string, unknown> | undefined,
  currentItems: Record<string, unknown>,
): boolean {
  if (!previousItems) return true;
  const keys = [
    config.campo_km,
    config.campo_km_da_ultima_revisao ?? "",
    config.campo_da_ultima_revisao ?? "",
  ].filter((key) => key !== "");
  return keys.some((keyLocal) => {
    const before = previousItems[keyLocal];
    const now = currentItems[keyLocal];
    return String(before ?? "") !== String(now ?? "");
  });
}

export async function armarProximaRevisao(
  context: ContextoDaArmacao,
  save: (fields: Record<string, unknown>) => Promise<boolean>,
): Promise<ResultadoDaArmacao> {
  const read = configuracaoDeRevisaoPorKm(context.settings);
  if (!read.ok) {
    return read.motivo === "ausente"
      ? { status: "nenhuma_escrita", motivo: "sem_configuracao" }
      : {
          status: "nenhuma_escrita",
          motivo: "configuracao_invalida",
          detalhe: read.detalhe ?? read.motivo,
        };
  }
  const config = read.config;

  if (!mexeuNaQuilometragem(config, context.camposAnteriores, context.campos)) {
    return { status: "nenhuma_escrita", motivo: "ja_gravada" };
  }

  const projection = projetarProximaRevisao({
    config,
    campos: context.campos,
    hoje: context.hoje,
  });

  if (projection.status !== "projetada") {
    return {
      status: "nenhuma_escrita",
      motivo: projection.status,
      ...("motivo" in projection ? { detalhe: projection.motivo } : {}),
    };
  }
  if (projection.ja_gravada) {
    return { status: "nenhuma_escrita", motivo: "ja_gravada", detalhe: projection.data };
  }

  let saved: boolean;
  try {
    saved = await save({ [config.campo_saida]: projection.data });
  } catch (error) {
    return {
      status: "falhou",
      motivo: "gravacao_falhou",
      detalhe: error instanceof Error ? error.message : String(error),
    };
  }
  if (!saved) return { status: "falhou", motivo: "gravacao_recusada" };

  return {
    status: "armada",
    data: projection.data,
    dia_do_aviso: projection.dia_do_aviso,
    campo: config.campo_saida,
    projecao: projection,
  };
}
