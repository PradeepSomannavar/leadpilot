
export function configWhenSavingFromScreen(entry: {

  gatilhoDaRegra: string | null | undefined;

  configDaRegra: unknown;

  gatilhoDaTela: string;

  configDaTela: Record<string, unknown>;
}): Record<string, unknown> {
  const sameTrigger = !!entry.gatilhoDaRegra && entry.gatilhoDaRegra === entry.gatilhoDaTela;
  const saved = sameTrigger ? entry.configDaRegra : null;


  const base =
    saved && typeof saved === "object" && !Array.isArray(saved)
      ? (saved as Record<string, unknown>)
      : {};
  return { ...base, ...entry.configDaTela };
}
