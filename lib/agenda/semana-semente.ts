import { partesNoFuso, instanteDe } from "./fuso";

/**
 * A SEMANA QUE A AGENDA ABRE — calculada no fuso de quem OLHA, não no do
 * servidor.
 */

/** Domingo, como a grade desenha (`weekStartsOn: 0`). */
const DIAS_NA_SEMANA = 7;

export interface SemanaSemente {
  /** O instante em que começa o domingo local. */
  de: Date;
  /** O instante em que começa o domingo SEGUINTE — fim exclusivo. */
  ate: Date;
}

/** A semana que contém `agora`, lida no `fuso` pedido. */
export function semanaSemente(agora: Date, fuso: string): SemanaSemente {
  const hoje = partesNoFuso(agora, fuso);
  const domingo = new Date(Date.UTC(hoje.ano, hoje.mes - 1, hoje.dia));
  domingo.setUTCDate(domingo.getUTCDate() - domingo.getUTCDay());

  const proximo = new Date(domingo);
  proximo.setUTCDate(proximo.getUTCDate() + DIAS_NA_SEMANA);

  const meiaNoiteLocal = (d: Date) =>
    instanteDe(
      { ano: d.getUTCFullYear(), mes: d.getUTCMonth() + 1, dia: d.getUTCDate(), hora: 0 },
      fuso,
    );

  return { de: meiaNoiteLocal(domingo), ate: meiaNoiteLocal(proximo) };
}

/** O DIA DE HOJE no fuso pedido, como a grade o desenha: `yyyy-MM-dd`. */
export function diaDeHojeNoFuso(agora: Date, fuso: string): string {
  const p = partesNoFuso(agora, fuso);
  const dd = (n: number) => String(n).padStart(2, "0");
  return `${p.ano}-${dd(p.mes)}-${dd(p.dia)}`;
}

/** A âncora local que representa aquele dia — ao MEIO-DIA, de propósito. */
export function ancoraLocalDoDia(dia: string): Date {
  const [ano, mes, d] = dia.split("-").map(Number);
  return new Date(ano!, mes! - 1, d!, 12, 0, 0, 0);
}
