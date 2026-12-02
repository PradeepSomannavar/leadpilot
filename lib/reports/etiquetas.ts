export interface LinhaDeEtiqueta {
  etiqueta: string;
  conversas: number;
  abertas: number;
  resolvidas: number;
  espera_media_segundos: number | null;
  fatia: number;
}

export interface RelatorioPorEtiqueta {
  janela: { de: string; ate: string; tz: string };
  linhas: LinhaDeEtiqueta[];
  total_etiquetagens: number;
  sem_dados: boolean;
  motivo: string | null;
  truncado: boolean;
}

function isoData(data: Date): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${data.getFullYear()}-${two(data.getMonth() + 1)}-${two(data.getDate())}`;
}

export function janelaDeDias(days: number, now: Date = new Date()): { de: string; ate: string } {
  const start = new Date(now);
  start.setDate(start.getDate() - (days - 1));
  return { de: isoData(start), ate: isoData(now) };
}

export function esperaLegivel(seconds: number | null): string {
  if (seconds === null) return "—";
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest > 0 ? `${hours}h${rest}` : `${hours}h`;
}
