// lib/propostas/documento/variaveis.ts
const DEFAULT_VARIABLE = /\{\{([a-zA-Z0-9_.]+)\}\}/g;

export function extrairVariaveis(text: string): string[] {
  const found = new Set<string>();
  for (const m of text.matchAll(DEFAULT_VARIABLE)) {
    // O padrão tem exatamente 1 grupo de captura — se `m` existe, `m[1]`
    // existe. O TS não sabe disso e tipa `m[1]` como `string | undefined`.
    found.add(m[1]!);
  }
  return [...found];
}

function resolvePath(data: Record<string, unknown>, path: string): unknown {
  return path.split(".").reduce<unknown>((current, key) => {
    if (current === null || typeof current !== "object") return undefined;
    return (current as Record<string, unknown>)[key];
  }, data);
}

function isValueAbsent(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === "string") return value.trim().length === 0;
  if (Array.isArray(value)) return value.length === 0;
  return false;
}

function formatValue(value: unknown): string {
  if (Array.isArray(value)) return value.join(", ");
  return String(value);
}

/**
 * Substitui `{{caminho}}` pelo valor resolvido em `dados` (spec §7 item 1).
 * Valor ausente vira "[a definir]" e entra em `faltantes` (item 2);
 */
export function substituirVariaveis(
  text: string,
  data: Record<string, unknown>,
): { textoRenderizado: string; faltantes: string[] } {
  const missing: string[] = [];
  const textRendered = text.replace(DEFAULT_VARIABLE, (_match, path: string) => {
    const value = resolvePath(data, path);
    if (isValueAbsent(value)) {
      missing.push(path);
      return "[a definir]";
    }
    return formatValue(value);
  });
  return { textoRenderizado: textRendered, faltantes: missing };
}
