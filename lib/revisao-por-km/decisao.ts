/**
 * A decisão de ARMAR a próxima revisão: quando projetar, o que gravar e o que
 * deixar como está (issue #4376).
 */
import {
  type ConfigDeRevisaoPorKm,
  type ResultadoDaProjecao,
  configuracaoDeRevisaoPorKm,
  projetarProximaRevisao,
} from "@/lib/revisao-por-km/conta";

/** O que a projeção virou, do ponto de vista de quem chamou. */
export type ResultadoDaArmacao =
  | { status: "armada"; data: string; dia_do_aviso: string; campo: string; projecao: Extract<ResultadoDaProjecao, { status: "projetada" }> }
  | { status: "nenhuma_escrita"; motivo: "ja_gravada" | "km_sem_avanco" | "sem_km" | "sem_data_de_retirada" | "sem_ritmo" | "sem_configuracao" | "configuracao_invalida" | "modulo_desligado"; detalhe?: string }
  | { status: "falhou"; motivo: "gravacao_recusada" | "gravacao_falhou"; detalhe?: string };

export interface ContextoDaArmacao {
  /** `crm_pipelines.settings` do funil do negócio. */
  settings: Record<string, unknown> | null;
  /** `crm_leads.custom_fields` DEPOIS da escrita que trouxe o km. */
  campos: Record<string, unknown>;
  /** `custom_fields` ANTES da escrita — só para saber se o km mudou. */
  camposAnteriores?: Record<string, unknown>;
  /** O dia da leitura no fuso da organização (`AAAA-MM-DD`). */
  hoje: string;
}

/** O km (ou a revisão anterior) mudou nesta escrita? Só assim a conta é refeita. */
export function mexeuNaQuilometragem(
  config: ConfigDeRevisaoPorKm,
  anteriores: Record<string, unknown> | undefined,
  atuais: Record<string, unknown>,
): boolean {
  if (!anteriores) return true;
  const chaves = [
    config.campo_km,
    config.campo_km_da_ultima_revisao ?? "",
    config.campo_da_ultima_revisao ?? "",
  ].filter((chave) => chave !== "");
  return chaves.some((chave) => {
    const antes = anteriores[chave];
    const agora = atuais[chave];
    return String(antes ?? "") !== String(agora ?? "");
  });
}

/**
 * A decisão completa. `gravar` é a porta da escrita (a função do banco, por
 * qualquer cliente) — devolve `true` quando o negócio ainda existe e é da …
 */
export async function armarProximaRevisao(
  contexto: ContextoDaArmacao,
  gravar: (campos: Record<string, unknown>) => Promise<boolean>,
): Promise<ResultadoDaArmacao> {
  const leitura = configuracaoDeRevisaoPorKm(contexto.settings);
  if (!leitura.ok) {
    return leitura.motivo === "ausente"
      ? { status: "nenhuma_escrita", motivo: "sem_configuracao" }
      : {
          status: "nenhuma_escrita",
          motivo: "configuracao_invalida",
          detalhe: leitura.detalhe ?? leitura.motivo,
        };
  }
  const config = leitura.config;

  if (!mexeuNaQuilometragem(config, contexto.camposAnteriores, contexto.campos)) {
    return { status: "nenhuma_escrita", motivo: "ja_gravada" };
  }

  const projecao = projetarProximaRevisao({
    config,
    campos: contexto.campos,
    hoje: contexto.hoje,
  });

  if (projecao.status !== "projetada") {
    return {
      status: "nenhuma_escrita",
      motivo: projecao.status,
      ...("motivo" in projecao ? { detalhe: projecao.motivo } : {}),
    };
  }
  if (projecao.ja_gravada) {
    return { status: "nenhuma_escrita", motivo: "ja_gravada", detalhe: projecao.data };
  }

  let gravou: boolean;
  try {
    gravou = await gravar({ [config.campo_saida]: projecao.data });
  } catch (erro) {
    return {
      status: "falhou",
      motivo: "gravacao_falhou",
      detalhe: erro instanceof Error ? erro.message : String(erro),
    };
  }
  if (!gravou) return { status: "falhou", motivo: "gravacao_recusada" };

  return {
    status: "armada",
    data: projecao.data,
    dia_do_aviso: projecao.dia_do_aviso,
    campo: config.campo_saida,
    projecao,
  };
}
