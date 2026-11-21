/** A dica da tela Marca sobre o relatório de dados do titular (#2503). */
export const DICA_DO_RELATORIO =
  'The {lei} report delivered to the client shows your company\'s {campo_alto}, not the name above — it\'s the legal name that\'s liable for the data. Check the "{campo}" field in Settings → Organization.';

/** A mesma frase SEM citar lei, para o país cuja citação ainda não foi revisada. */
export const DICA_DO_RELATORIO_SEM_LEI =
  'The report delivered to the client shows your company\'s {campo_alto}, not the name above — it\'s the legal name that\'s liable for the data. Check the "{campo}" field in Settings → Organization.';

/** O vocabulário do país que a frase cita — vem do perfil, nunca do componente. */
export interface VocabularioDaEmpresa {
  /**
   * Nome da lei no país: "LGPD", "RGPD". `null` = país sem citação revisada,
   * e aí a frase sai sem lei nenhuma (`DICA_DO_RELATORIO_SEM_LEI`).
   */
  lei: string | null;
  /** Rótulo do nome legal no país: "Razão social", "Denominação social". */
  rotuloNomeLegal: string;
}

/** A frase pronta: traduz o template e preenche o vocabulário do país. */
export function dicaDoRelatorio(
  t: (texto: string) => string,
  vocabulario: VocabularioDaEmpresa,
): string {
  const campo = t(vocabulario.rotuloNomeLegal);
  return (vocabulario.lei ? t(DICA_DO_RELATORIO) : t(DICA_DO_RELATORIO_SEM_LEI))
    .replace("{lei}", vocabulario.lei ?? "")
    .replace("{campo_alto}", campo.toUpperCase())
    .replace("{campo}", campo);
}
