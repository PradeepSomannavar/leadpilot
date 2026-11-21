import type { Queryable } from "../queue/queue";

/** Lista FECHADA de ajustes de estilo que o produto sabe aplicar e testar. */
export const AJUSTES_DE_ESTILO = ["sem_travessao_longo"] as const;
export type AjusteDeEstilo = (typeof AJUSTES_DE_ESTILO)[number];

/** Prefixo no vocabulário aberto de `org_guardrail_layers`. */
const PREFIXO = "estilo:";

export type AjustesDeEstiloDaOrg = Record<AjusteDeEstilo, boolean>;

export const AJUSTES_DESLIGADOS: AjustesDeEstiloDaOrg = {
  sem_travessao_longo: false,
};

export function chavePersistidaDoAjuste(ajuste: AjusteDeEstilo): string {
  return `${PREFIXO}${ajuste}`;
}

export function ajusteDaChavePersistida(layer: string): AjusteDeEstilo | null {
  if (!layer.startsWith(PREFIXO)) return null;
  const ajuste = layer.slice(PREFIXO.length);
  return (AJUSTES_DE_ESTILO as readonly string[]).includes(ajuste)
    ? (ajuste as AjusteDeEstilo)
    : null;
}

/** O que a leitura viu — e se ela chegou a ver. */
export interface LeituraDosAjustes {
  ajustes: AjustesDeEstiloDaOrg;
  /**
   * `true` quando a consulta falhou e os ajustes acima são o default, não a
   * escolha da organização. Quem chama registra isso:
   */
  leituraFalhou: boolean;
}

/**
 * Lê somente escolhas conhecidas da organização. Ausência de linha = desligado,
 * que é o default de produto pedido pela #378.
 */
export async function lerAjustesDeEstiloDaOrg(
  db: Queryable,
  organizationId: string,
): Promise<LeituraDosAjustes> {
  try {
    const { rows } = await db.query<{ layer: string; enabled: boolean }>(
      `select layer, enabled
         from org_guardrail_layers
        where organization_id = $1
          and layer = any($2::text[])`,
      [organizationId, AJUSTES_DE_ESTILO.map(chavePersistidaDoAjuste)],
    );
    const ajustes = { ...AJUSTES_DESLIGADOS };
    for (const row of rows) {
      const ajuste = ajusteDaChavePersistida(row.layer);
      if (ajuste !== null) ajustes[ajuste] = row.enabled;
    }
    return { ajustes, leituraFalhou: false };
  } catch {
    return { ajustes: { ...AJUSTES_DESLIGADOS }, leituraFalhou: true };
  }
}

/** Primeiro item da lista fechada: troca travessão longo por vírgula + espaço. */
export function removerTravessaoLongo(texto: string): string {
  return texto
    .replace(/(^|\r?\n)[ \t]*(?:—[ \t]*)+/g, "$1")
    .replace(/[ \t]*(?:—[ \t]*)+(?=\r?\n|$)/g, "")
    .replace(/([,:;])[ \t]*(?:—[ \t]*)+/g, "$1 ")
    .replace(/[ \t]*(?:—[ \t]*)+/g, ", ");
}

/** Aplica os itens ligados em ordem de código, nunca por regra livre do usuário. */
export function aplicarAjustesDeEstilo(
  texto: string,
  ajustes: AjustesDeEstiloDaOrg,
): string {
  let resultado = texto;
  if (ajustes.sem_travessao_longo) resultado = removerTravessaoLongo(resultado);
  return resultado;
}
