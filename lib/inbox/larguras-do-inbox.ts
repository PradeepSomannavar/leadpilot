

export type FaixaId = "md" | "xl" | "2xl";

export interface LargurasDoInbox {
  lista: number;
  ficha: number;
}

export interface Faixa {
  id: FaixaId;

  min: number;

  lista: number;

  ficha: number;

  temFicha: boolean;
}

export const LIMITES_LISTA = { min: 240, max: 520 } as const;
export const LIMITES_FICHA = { min: 260, max: 560 } as const;
export const CONVERSA_MINIMA = 420;

export const PASSO_TECLADO = 16;


export const FAIXAS: readonly Faixa[] = [
  { id: "2xl", min: 1536, lista: 300, ficha: 320, temFicha: true },
  { id: "xl", min: 1280, lista: 272, ficha: 296, temFicha: true },
  { id: "md", min: 768, lista: 300, ficha: 300, temFicha: false },
];


export function faixaDaLargura(width: number): Faixa | null {
  if (!Number.isFinite(width) || width <= 0) return null;
  return FAIXAS.find((f) => width >= f.min) ?? null;
}

export function largurasPadrao(band: Faixa): LargurasDoInbox {
  return { lista: band.lista, ficha: band.ficha };
}

function limit(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}


export function limitarLista(value: number): number {
  if (!Number.isFinite(value)) return LIMITES_LISTA.min;
  return limit(Math.round(value), LIMITES_LISTA.min, LIMITES_LISTA.max);
}


export function limitarFicha(value: number): number {
  if (!Number.isFinite(value)) return LIMITES_FICHA.min;
  return limit(Math.round(value), LIMITES_FICHA.min, LIMITES_FICHA.max);
}


export function resolverLarguras(request: {
  lista: number;
  ficha: number;
  larguraContainer: number;
  temFicha: boolean;
}): LargurasDoInbox {
  let list = limitarLista(request.lista);
  let record = limitarFicha(request.ficha);
  const recordBusy = request.temFicha ? record : 0;

  const measure = Number.isFinite(request.larguraContainer) && request.larguraContainer > 0;
  if (!measure) return { lista: list, ficha: record };

  const remainder = () => request.larguraContainer - list - recordBusy;
  if (remainder() < CONVERSA_MINIMA && list > LIMITES_LISTA.min) {
    list = Math.max(
      LIMITES_LISTA.min,
      Math.min(list, Math.round(request.larguraContainer - recordBusy - CONVERSA_MINIMA)),
    );
  }
  if (request.temFicha && remainder() < CONVERSA_MINIMA && record > LIMITES_FICHA.min) {
    record = Math.max(
      LIMITES_FICHA.min,
      Math.min(record, Math.round(request.larguraContainer - list - CONVERSA_MINIMA)),
    );
  }
  return { lista: list, ficha: record };
}


export function moverPorSeta(
  column: "lista" | "ficha",
  current: number,
  key: string,
): number | null {
  const step = key === "ArrowLeft" ? -PASSO_TECLADO : key === "ArrowRight" ? PASSO_TECLADO : 0;
  if (step === 0) return null;
  return column === "lista"
    ? limitarLista(current + step)
    : limitarFicha(current - step);
}


export interface StorageLeve {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function chaveDaFaixa(band: FaixaId): string {
  return `inbox:divisorias:${band}`;
}


export function lerLarguras(
  storage: StorageLeve | null | undefined,
  band: FaixaId,
): LargurasDoInbox | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(chaveDaFaixa(band));
    if (!raw) return null;
    const data = JSON.parse(raw) as { lista?: unknown; ficha?: unknown };
    if (typeof data?.lista !== "number" || typeof data?.ficha !== "number") return null;
    if (!Number.isFinite(data.lista) || !Number.isFinite(data.ficha)) return null;


    return { lista: limitarLista(data.lista), ficha: limitarFicha(data.ficha) };
  } catch {
    return null;
  }
}


export function gravarLarguras(
  storage: StorageLeve | null | undefined,
  band: FaixaId,
  widths: LargurasDoInbox | null,
): void {
  if (!storage) return;
  try {
    if (!widths) {
      storage.removeItem(chaveDaFaixa(band));
      return;
    }
    storage.setItem(
      chaveDaFaixa(band),
      JSON.stringify({ lista: limitarLista(widths.lista), ficha: limitarFicha(widths.ficha) }),
    );
  } catch {
    // Sem persistência o ajuste vale nesta sessão.
  }
}
