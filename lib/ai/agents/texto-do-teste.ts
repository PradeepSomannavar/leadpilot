


export const LIMITE_DO_TEXTO_DO_TESTE = 4000;


export const LIMITE_DA_RESPOSTA_DO_TESTE = 8000;


const CUTOFF_MARKER = "… (truncado)";


export function textoDoTeste(value: unknown, limit: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed === "") return null;
  if (trimmed.length <= limit) return trimmed;

  return `${trimmed.slice(0, limit - CUTOFF_MARKER.length)}${CUTOFF_MARKER}`;
}


export function perguntaDoTeste(value: unknown): string | null {
  return textoDoTeste(value, LIMITE_DO_TEXTO_DO_TESTE);
}


export function respostaDoTeste(value: unknown): string | null {
  return textoDoTeste(value, LIMITE_DA_RESPOSTA_DO_TESTE);
}
