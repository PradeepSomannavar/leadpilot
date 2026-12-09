

function twoDigits(n: number): string {
  return String(n).padStart(2, "0");
}


function offsetLocal(d: Date): string {


  const minutes = -d.getTimezoneOffset();
  const signal = minutes >= 0 ? "+" : "-";
  const absolute = Math.abs(minutes);
  return `${signal}${twoDigits(Math.floor(absolute / 60))}:${twoDigits(absolute % 60)}`;
}


export function localMonth(now: Date = new Date()): string {
  return `${now.getFullYear()}-${twoDigits(now.getMonth() + 1)}`;
}


function firstDayLocal(year: number, monthZero: number): string {


  const d = new Date(year, monthZero, 1, 0, 0, 0, 0);
  return (
    `${d.getFullYear()}-${twoDigits(d.getMonth() + 1)}-${twoDigits(d.getDate())}` +
    `T00:00:00${offsetLocal(d)}`
  );
}

/**
 * A janela do mês `YYYY-MM`: de `[1º dia 00:00 local, 1º dia do mês seguinte)`.
 * O limite de cima é EXCLUSIVO (`<`), como o resto do produto compara janelas.
 */
export function monthWindow(month: string): { from: string; to: string } {
  const [yearText, monthText] = month.split("-");
  const year = Number(yearText);
  const monthZero = Number(monthText) - 1;
  if (!Number.isInteger(year) || !Number.isInteger(monthZero) || monthZero < 0 || monthZero > 11) {
    throw new Error(`invalid month: ${month}`);
  }
  return { from: firstDayLocal(year, monthZero), to: firstDayLocal(year, monthZero + 1) };
}


export function readableMonth(period: string | null): string | null {
  if (!period || period.length < 7) return null;
  return `${period.slice(5, 7)}/${period.slice(0, 4)}`;
}
