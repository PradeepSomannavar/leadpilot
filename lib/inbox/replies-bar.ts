


export interface LightweightStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}


export const COLLAPSED_VISIBLE_FEATURES = 6;


interface HasId {
  id: string;
}

export interface CollapsedBar<T> {

  visiveis: T[];

  restantes: number;
}


export function visibleFeatures<T extends HasId>(
  features: readonly T[],
  open: boolean,
): CollapsedBar<T> {
  if (open || features.length <= COLLAPSED_VISIBLE_FEATURES) {
    return { visiveis: [...features], restantes: 0 };
  }
  return {
    visiveis: features.slice(0, COLLAPSED_VISIBLE_FEATURES),
    restantes: features.length - COLLAPSED_VISIBLE_FEATURES,
  };
}


export function barKey(userId: string | null | undefined): string {
  return `inbox:respostas-rapidas:${userId || "anon"}`;
}


export function readBarOpen(
  storage: LightweightStorage | null | undefined,
  key: string,
): boolean {
  if (!storage) return false;
  try {
    return storage.getItem(key) === "aberta";
  } catch {
    return false;
  }
}


export function saveBarOpen(
  storage: LightweightStorage | null | undefined,
  key: string,
  open: boolean,
): void {
  if (!storage) return;
  try {
    storage.setItem(key, open ? "aberta" : "fechada");
  } catch {
    // Sem persistência o ajuste vale nesta sessão.
  }
}


export function browserStorage(): LightweightStorage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
