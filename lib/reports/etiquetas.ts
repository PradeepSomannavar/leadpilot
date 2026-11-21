/**
 * O formato de `GET /api/v1/reports/tags` (#1888) — a tela lê EXATAMENTE o
 * que a rota entrega, sem recalcular nada.
 */
export interface LinhaDeEtiqueta {
  etiqueta: string;
  conversas: number;
  abertas: number;
  resolvidas: number;
  /** `null` = nenhuma conversa da etiqueta teve espera mensurável. */
  espera_media_segundos: number | null;
  /** 0–100, já arredondado pela rota — a barra não recalcula nem divide de novo. */
  fatia: number;
}

/** A resposta inteira de `/api/v1/reports/tags`. */
export interface RelatorioPorEtiqueta {
  /** A régua junto do número: período e fuso de quem leu. */
  janela: { de: string; ate: string; tz: string };
  linhas: LinhaDeEtiqueta[];
  /**
   * Soma das etiquetagens — o denominador das fatias: uma conversa de duas
   * etiquetas conta em DUAS linhas, pela própria regra da rota.
   */
  total_etiquetagens: number;
  /**
   * Duas ausências, ditas: `nenhuma_etiqueta_em_uso` ou
   * `nenhuma_conversa_com_etiqueta_no_periodo`.
   */
  sem_dados: boolean;
  motivo: string | null;
  /** A leitura foi cortada antes do fim — o corte é DITO, nunca silencioso. */
  truncado: boolean;
}

function isoData(data: Date): string {
  const dois = (n: number) => String(n).padStart(2, "0");
  return `${data.getFullYear()}-${dois(data.getMonth() + 1)}-${dois(data.getDate())}`;
}

/**
 * Janela SEMIABERTA [de, ate] de `dias` dias de CALENDÁRIO, com o mesmo corte
 * da rota:
 */
export function janelaDeDias(dias: number, agora: Date = new Date()): { de: string; ate: string } {
  const inicio = new Date(agora);
  inicio.setDate(inicio.getDate() - (dias - 1));
  return { de: isoData(inicio), ate: isoData(agora) };
}

/**
 * A espera em algo que se lê: `—` para `null` (não medido, nunca zero) e
 * unidades curtas que não precisam de tradução — 45s, 12 min, 1h30.
 */
export function esperaLegivel(segundos: number | null): string {
  if (segundos === null) return "—";
  if (segundos < 60) return `${segundos}s`;
  const minutos = Math.round(segundos / 60);
  if (minutos < 60) return `${minutos} min`;
  const horas = Math.floor(minutos / 60);
  const resto = minutos % 60;
  return resto > 0 ? `${horas}h${resto}` : `${horas}h`;
}
