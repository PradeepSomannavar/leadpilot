/** A taxa histórica de ganho por etapa (issue #1753) — a CONTA, sem rota nem tela. */
import type { Json } from "@/lib/database.types";

/**
 * Abaixo disso não há sugestão, só a contagem. Issue #1753: «sem sugestão
 * abaixo de 10 casos». Fixo e exportado para a tela poder citar a régua.
 */
export const MINIMO_DE_CASOS = 10;

/** Uma linha de `crm_lead_activities` com `type = 'stage_changed'`. */
export interface AtividadeDaEtapa {
  lead_id: string;
  performed_at: string;
  payload: Json;
}

/** O que a conta precisa saber de cada etapa do funil. */
export interface EtapaDaTaxa {
  id: string;
  is_won: boolean;
  is_lost: boolean;
}

/** A janela de tempo que o número declara — ele não existe sem ela. */
export interface Janela {
  inicio: string;
  fim: string;
}

/** A contagem de UMA etapa, com a amostra sempre à vista. */
export interface TaxaDaEtapa {
  etapa_id: string;
  /** Encerrados que passaram por aqui na janela — o DENOMINADOR visível. */
  total: number;
  /** Desses, quantos terminaram ganhos. */
  ganhos: number;
  /** `null` quando `total` é 0: sem dados, não zero porcento. */
  percentual: number | null;
  /** Fração que a rota sugere gravar, ou `null` quando a amostra é pequena. */
  sugestao: number | null;
}

/** Lê um id de etapa do payload, aceitando as DUAS grafias dos escritores. */
function idDaEtapa(payload: Json, ...chaves: string[]): string | null {
  if (payload === null || typeof payload !== "object" || Array.isArray(payload)) return null;
  const registro = payload as Record<string, unknown>;
  for (const chave of chaves) {
    const valor = registro[chave];
    if (typeof valor === "string" && valor.length > 0) return valor;
  }
  return null;
}

/** Calcula a taxa de cada etapa do funil. */
export function calcularTaxas(
  atividades: readonly AtividadeDaEtapa[],
  etapas: readonly EtapaDaTaxa[],
  janela: Janela,
): TaxaDaEtapa[] {
  const inicio = Date.parse(janela.inicio);
  const fim = Date.parse(janela.fim);

  // etapa de GANHO ou de PERDA → o negócio que aterrissa nela está encerrado.
  const desfechos = new Map<string, boolean>();
  for (const etapa of etapas) {
    if (etapa.is_won || etapa.is_lost) desfechos.set(etapa.id, etapa.is_won);
  }

  interface Mudanca {
    quando: number;
    de: string | null;
    para: string | null;
  }
  const porNegocio = new Map<string, Mudanca[]>();

  for (const atividade of atividades) {
    const quando = Date.parse(atividade.performed_at);
    if (!Number.isFinite(quando) || quando < inicio || quando > fim) continue;
    const mudancas = porNegocio.get(atividade.lead_id) ?? [];
    mudancas.push({
      quando,
      de: idDaEtapa(atividade.payload, "from_stage_id", "de"),
      para: idDaEtapa(atividade.payload, "to_stage_id", "para"),
    });
    porNegocio.set(atividade.lead_id, mudancas);
  }

  const contagem = new Map<string, { total: number; ganhos: number }>();

  for (const mudancas of porNegocio.values()) {
    mudancas.sort((a, b) => a.quando - b.quando);

    // O estado atual do negócio é o destino da ÚLTIMA mudança legível da
    // janela.
    let destino: string | null = null;
    const passou: string[] = [];
    for (const mudanca of mudancas) {
      if (mudanca.de) passou.push(mudanca.de);
      if (mudanca.para) {
        passou.push(mudanca.para);
        destino = mudanca.para;
      }
    }
    if (destino === null) continue;
    const ganhou = desfechos.get(destino);
    if (ganhou === undefined) continue; // aberto — os abertos ficam de fora.

    for (const etapaId of new Set(passou)) {
      const atual = contagem.get(etapaId) ?? { total: 0, ganhos: 0 };
      atual.total += 1;
      if (ganhou) atual.ganhos += 1;
      contagem.set(etapaId, atual);
    }
  }

  return etapas.map((etapa) => {
    const atual = contagem.get(etapa.id) ?? { total: 0, ganhos: 0 };
    const percentual =
      atual.total > 0 ? Math.round((100 * atual.ganhos) / atual.total) : null;
    return {
      etapa_id: etapa.id,
      total: atual.total,
      ganhos: atual.ganhos,
      percentual,
      sugestao: atual.total >= MINIMO_DE_CASOS ? percentual : null,
    };
  });
}
