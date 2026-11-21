/**
 * As duas peças puras do editor da jornada (issue #2312): o BOTÃO de copiar e
 * o RESUMO do que foi publicado.
 */
import type { ScheduleWindow } from "@/lib/schemas/routing";

/** dom=0 … sáb=6 (`scheduleWindowSchema`). Dias úteis: segunda(1) … sexta(5). */
export const DIAS_UTEIS = [1, 2, 3, 4, 5] as const;

/** Rótulos curtos da semana — os MESMOS que a coluna Horário já usa. */
export const ROTULOS_DOS_DIAS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

/**
 * Mesmo número do `.max(50)` de `availabilityScheduleSchema.windows`
 * (lib/schemas/routing.ts).
 */
export const LIMITE_DE_JANELAS = 50;

type Tradutor = (texto: string) => string;

/** Copia as faixas do dia-modelo para os outros dias úteis. */
export function copiarParaDiasUteis(windows: ScheduleWindow[]): ScheduleWindow[] {
  if (windows.length === 0) return windows;

  const diaModelo = windows[0]?.dow;
  if (diaModelo === undefined) return windows;
  const faixas = windows
    .filter((w) => w.dow === diaModelo)
    .map(({ start, end }) => ({ start, end }));

  const alvos: number[] = DIAS_UTEIS.filter((dow) => dow !== diaModelo);
  const preservadas = windows.filter((w) => !alvos.includes(w.dow));
  const copiadas = alvos.flatMap((dow) => faixas.map((faixa) => ({ dow, ...faixa })));

  return [...preservadas, ...copiadas];
}

/**
 * Há o que copiar, e cabe no limite da rota? Se não, o botão fica desligado —
 * sem janela nenhuma o clique não faria nada, e passar do limite viraria erro …
 */
export function podeCopiarParaDiasUteis(windows: ScheduleWindow[]): boolean {
  return windows.length > 0 && copiarParaDiasUteis(windows).length <= LIMITE_DE_JANELAS;
}

/** O resumo do que foi GRAVADO, uma linha por faixa: `Seg–Sex 08:00–11:30`. */
export function resumoDaJornada(windows: ScheduleWindow[], t: Tradutor): string[] {
  if (windows.length === 0) return [t("Not published")];

  const diasPorFaixa = new Map<string, Set<number>>();
  for (const w of windows) {
    const faixa = `${w.start}–${w.end}`;
    const dias = diasPorFaixa.get(faixa) ?? new Set<number>();
    dias.add(w.dow);
    diasPorFaixa.set(faixa, dias);
  }

  return [...diasPorFaixa].map(([faixa, dows]) => `${rotularDias([...dows], t)} ${faixa}`);
}

/** `1,2,3,5` → `Seg–Sex, Sáb`… vizinhos viram trecho, o resto vira lista. */
function rotularDias(dows: number[], t: Tradutor): string {
  const ordenados = [...new Set(dows)].sort((a, b) => a - b);
  const pecas: string[] = [];
  let trecho: number[] = [];
  let anterior: number | null = null;

  for (const dow of ordenados) {
    if (anterior !== null && dow === anterior + 1) {
      trecho.push(dow);
    } else {
      if (trecho.length > 0) pecas.push(rotuloDoTrecho(trecho, t));
      trecho = [dow];
    }
    anterior = dow;
  }
  if (trecho.length > 0) pecas.push(rotuloDoTrecho(trecho, t));

  return pecas.join(", ");
}

/** Um trecho de dias vizinhos: `Seg–Sex`; um dia solto: `Seg`. */
function rotuloDoTrecho(trecho: number[], t: Tradutor): string {
  const primeiro = trecho[0];
  const ultimo = trecho[trecho.length - 1];
  if (primeiro === undefined || ultimo === undefined) return "";
  const doPrimeiro = t(ROTULOS_DOS_DIAS[primeiro] ?? "");
  const doUltimo = t(ROTULOS_DOS_DIAS[ultimo] ?? "");
  return trecho.length > 1 ? `${doPrimeiro}–${doUltimo}` : doPrimeiro;
}
