


export interface StorageLeve {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}


export const RECURSOS_VISIVEIS_RECOLHIDA = 6;


interface HasId {
  id: string;
}

export interface BarraRecolhida<T> {

  visiveis: T[];

  restantes: number;
}


export function recursosVisiveis<T extends HasId>(
  features: readonly T[],
  open: boolean,
): BarraRecolhida<T> {
  if (open || features.length <= RECURSOS_VISIVEIS_RECOLHIDA) {
    return { visiveis: [...features], restantes: 0 };
  }
  return {
    visiveis: features.slice(0, RECURSOS_VISIVEIS_RECOLHIDA),
    restantes: features.length - RECURSOS_VISIVEIS_RECOLHIDA,
  };
}


export function chaveDaBarra(userId: string | null | undefined): string {
  return `inbox:respostas-rapidas:${userId || "anon"}`;
}


export function lerBarraAberta(
  storage: StorageLeve | null | undefined,
  key: string,
): boolean {
  if (!storage) return false;
  try {
    return storage.getItem(key) === "aberta";
  } catch {
    return false;
  }
}


export function gravarBarraAberta(
  storage: StorageLeve | null | undefined,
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


export function armazenamentoDoNavegador(): StorageLeve | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
