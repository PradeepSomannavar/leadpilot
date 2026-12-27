

export type RangeId = "md" | "xl" | "2xl";

export interface LargurasDoInbox {
  lista: number;
  ficha: number;
}

export interface Range {
  id: RangeId;

  min: number;

  lista: number;

  ficha: number;

  temFicha: boolean;
}

export const LIST_LIMITS = { min: 240, max: 520 } as const;
export const RECORD_LIMITS = { min: 260, max: 560 } as const;
export const MIN_CONVERSATION_WIDTH = 420;

export const KEYBOARD_STEP = 16;


export const FAIXAS: readonly Range[] = [
  { id: "2xl", min: 1536, lista: 300, ficha: 320, temFicha: true },
  { id: "xl", min: 1280, lista: 272, ficha: 296, temFicha: true },
  { id: "md", min: 768, lista: 300, ficha: 300, temFicha: false },
];


export function widthRange(width: number): Range | null {
  if (!Number.isFinite(width) || width <= 0) return null;
  return FAIXAS.find((f) => width >= f.min) ?? null;
}

export function largurasPadrao(band: Range): LargurasDoInbox {
  return { lista: band.lista, ficha: band.ficha };
}

function limit(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}


export function clampList(value: number): number {
  if (!Number.isFinite(value)) return LIST_LIMITS.min;
  return limit(Math.round(value), LIST_LIMITS.min, LIST_LIMITS.max);
}


export function clampRecord(value: number): number {
  if (!Number.isFinite(value)) return RECORD_LIMITS.min;
  return limit(Math.round(value), RECORD_LIMITS.min, RECORD_LIMITS.max);
}


export function resolverLarguras(request: {
  lista: number;
  ficha: number;
  larguraContainer: number;
  temFicha: boolean;
}): LargurasDoInbox {
  let list = clampList(request.lista);
  let record = clampRecord(request.ficha);
  const recordBusy = request.temFicha ? record : 0;

  const measure = Number.isFinite(request.larguraContainer) && request.larguraContainer > 0;
  if (!measure) return { lista: list, ficha: record };

  const remainder = () => request.larguraContainer - list - recordBusy;
  if (remainder() < MIN_CONVERSATION_WIDTH && list > LIST_LIMITS.min) {
    list = Math.max(
      LIST_LIMITS.min,
      Math.min(list, Math.round(request.larguraContainer - recordBusy - MIN_CONVERSATION_WIDTH)),
    );
  }
  if (request.temFicha && remainder() < MIN_CONVERSATION_WIDTH && record > RECORD_LIMITS.min) {
    record = Math.max(
      RECORD_LIMITS.min,
      Math.min(record, Math.round(request.larguraContainer - list - MIN_CONVERSATION_WIDTH)),
    );
  }
  return { lista: list, ficha: record };
}


export function moveByArrowKey(
  column: "lista" | "ficha",
  current: number,
  key: string,
): number | null {
  const step = key === "ArrowLeft" ? -KEYBOARD_STEP : key === "ArrowRight" ? KEYBOARD_STEP : 0;
  if (step === 0) return null;
  return column === "lista"
    ? clampList(current + step)
    : clampRecord(current - step);
}


export interface LightweightStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function rangeKey(band: RangeId): string {
  return `inbox:divisorias:${band}`;
}


export function readWidths(
  storage: LightweightStorage | null | undefined,
  band: RangeId,
): LargurasDoInbox | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(rangeKey(band));
    if (!raw) return null;
    const data = JSON.parse(raw) as { lista?: unknown; ficha?: unknown };
    if (typeof data?.lista !== "number" || typeof data?.ficha !== "number") return null;
    if (!Number.isFinite(data.lista) || !Number.isFinite(data.ficha)) return null;


    return { lista: clampList(data.lista), ficha: clampRecord(data.ficha) };
  } catch {
    return null;
  }
}


export function saveWidths(
  storage: LightweightStorage | null | undefined,
  band: RangeId,
  widths: LargurasDoInbox | null,
): void {
  if (!storage) return;
  try {
    if (!widths) {
      storage.removeItem(rangeKey(band));
      return;
    }
    storage.setItem(
      rangeKey(band),
      JSON.stringify({ lista: clampList(widths.lista), ficha: clampRecord(widths.ficha) }),
    );
  } catch {
    // Sem persistência o ajuste vale nesta sessão.
  }
}
