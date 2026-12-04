
interface Brand {

  emVoo: number;

  aberta: number;

  assentada: number | null;
}

const ECHOES = new Map<string, Brand>();


const MARGIN_MS = 1_000;


const FALLBACK_MS = 4_000;


export function marcarEcoLocal(leadId: string, now = Date.now()): void {
  const brand = ECHOES.get(leadId);
  if (brand) {


    brand.emVoo += 1;
    brand.aberta = now;
    brand.assentada = null;
    return;
  }
  ECHOES.set(leadId, { emVoo: 1, aberta: now, assentada: null });
}


export function liberarEcoLocal(leadId: string, now = Date.now()): void {
  const brand = ECHOES.get(leadId);
  if (!brand) return;
  brand.emVoo -= 1;
  if (brand.emVoo > 0) return;
  brand.emVoo = 0;
  brand.assentada = now;
}


export function ehEcoLocal(leadId: string, now = Date.now()): boolean {
  const brand = ECHOES.get(leadId);
  if (!brand) return false;

  const expired =
    brand.assentada === null
      ? now - brand.aberta > FALLBACK_MS
      : now - brand.assentada > MARGIN_MS;

  if (expired) {
    ECHOES.delete(leadId);
    return false;
  }
  return true;
}


export function limparEcosLocais(): void {
  ECHOES.clear();
}
