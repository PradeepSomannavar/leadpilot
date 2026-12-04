


export const CHAVE_DOS_BOTOES_DO_MODELO = "template_buttons";


const MAXIMUM_OF_BUTTONS = 10;

function texts(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  return list
    .filter((t): t is string => typeof t === "string" && t.trim().length > 0)
    .map((t) => t.trim())
    .slice(0, MAXIMUM_OF_BUTTONS);
}


export function botoesDoModelo(components: unknown): string[] {
  if (!Array.isArray(components)) return [];
  const group = components.find(
    (c): c is { buttons?: unknown } =>
      c !== null && typeof c === "object" && String((c as { type?: unknown }).type ?? "").toUpperCase() === "BUTTONS",
  );
  if (!group || !Array.isArray(group.buttons)) return [];
  return texts(group.buttons.map((b) => (b !== null && typeof b === "object" ? (b as { text?: unknown }).text : null)));
}

/** Os botões gravados numa mensagem, ou `[]` — nunca lança: `metadata` é jsonb aberto. */
export function lerBotoesDoModelo(metadata: Record<string, unknown> | null | undefined): string[] {
  return texts(metadata?.[CHAVE_DOS_BOTOES_DO_MODELO]);
}
