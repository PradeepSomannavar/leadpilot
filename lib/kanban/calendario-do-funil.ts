import type { Lead } from "@/lib/types/leads";

/** As datas do funil em dias de calendário (#2770). */

/** `YYYY-MM-DD` de uma data no fuso de quem lê. */
function chaveDoDia(data: Date): string {
  const mes = String(data.getMonth() + 1).padStart(2, "0");
  const dia = String(data.getDate()).padStart(2, "0");
  return `${data.getFullYear()}-${mes}-${dia}`;
}

export { chaveDoDia };

const RE_DATA = /^(\d{4})-(\d{2})-(\d{2})$/;

/** O dia que um valor de campo significa, ou `null` se ele não é data. */
export function diaDe(valor: unknown): string | null {
  if (typeof valor !== "string") return null;
  const bruto = valor.trim();
  if (!bruto) return null;

  const pedacos = RE_DATA.exec(bruto);
  if (pedacos) {
    const [, anoTxt, mesTxt, diaTxt] = pedacos;
    const ano = Number(anoTxt);
    const mes = Number(mesTxt);
    const dia = Number(diaTxt);
    const conferido = new Date(ano, mes - 1, dia);
    const existe =
      conferido.getFullYear() === ano &&
      conferido.getMonth() === mes - 1 &&
      conferido.getDate() === dia;
    return existe ? `${anoTxt}-${mesTxt}-${diaTxt}` : null;
  }

  const cheia = new Date(bruto);
  return Number.isNaN(cheia.getTime()) ? null : chaveDoDia(cheia);
}

/** Teto do intervalo entre dois campos, em dias. */
export const LIMITE_DO_INTERVALO = 366;

/**
 * Os dias em que o negócio aparece: o do campo inicial, e — se houver um
 * segundo campo escolhido e ele for coerente — todos os dias do intervalo.
 */
export function diasDoNegocio(
  lead: Lead,
  campo: string,
  campoFim?: string | null,
): string[] {
  const inicio = diaDe(lead.custom_fields?.[campo]);
  if (!inicio) return [];
  if (!campoFim || campoFim === campo) return [inicio];

  const fim = diaDe(lead.custom_fields?.[campoFim]);
  if (!fim || fim < inicio) return [inicio];

  const [ano1, mes1, dia1] = inicio.split("-").map(Number);
  const [ano2, mes2, dia2] = fim.split("-").map(Number);
  const cursor = new Date(ano1!, mes1! - 1, dia1!);
  const limite = new Date(ano2!, mes2! - 1, dia2!);

  const dias: string[] = [];
  while (cursor <= limite && dias.length < LIMITE_DO_INTERVALO) {
    dias.push(chaveDoDia(cursor));
    cursor.setDate(cursor.getDate() + 1);
  }
  return dias;
}

/** Dia → negócios que aparecem nele, na ordem da lista do funil. */
export function negociosPorDia(
  leads: readonly Lead[],
  campo: string,
  campoFim?: string | null,
): Map<string, Lead[]> {
  const porDia = new Map<string, Lead[]>();
  for (const lead of leads) {
    for (const dia of diasDoNegocio(lead, campo, campoFim)) {
      const doDia = porDia.get(dia);
      if (doDia) doDia.push(lead);
      else porDia.set(dia, [lead]);
    }
  }
  return porDia;
}

/**
 * O mês em grade de 7 colunas, começando no domingo — o mesmo desenho do
 * calendário de tarefas, para as duas telas não discordarem de onde a semana …
 */
export function gradeDoMes(ano: number, mes: number): (Date | null)[] {
  const primeiroDiaDaSemana = new Date(ano, mes, 1).getDay();
  const diasNoMes = new Date(ano, mes + 1, 0).getDate();
  const grade: (Date | null)[] = Array<Date | null>(primeiroDiaDaSemana).fill(null);
  for (let dia = 1; dia <= diasNoMes; dia++) grade.push(new Date(ano, mes, dia));
  while (grade.length % 7 !== 0) grade.push(null);
  return grade;
}

/** Os 7 dias da semana que contêm `data`, domingo primeiro (mesma grade do mês). */
export function diasDaSemana(data: Date): Date[] {
  const domingo = new Date(data.getFullYear(), data.getMonth(), data.getDate() - data.getDay());
  return Array.from({ length: 7 }, (_, i) =>
    new Date(domingo.getFullYear(), domingo.getMonth(), domingo.getDate() + i),
  );
}
