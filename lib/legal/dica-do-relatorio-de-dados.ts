
export const DICA_DO_RELATORIO =
  'The {lei} report delivered to the client shows your company\'s {campo_alto}, not the name above — it\'s the legal name that\'s liable for the data. Check the "{campo}" field in Settings → Organization.';


export const DICA_DO_RELATORIO_SEM_LEI =
  'The report delivered to the client shows your company\'s {campo_alto}, not the name above — it\'s the legal name that\'s liable for the data. Check the "{campo}" field in Settings → Organization.';


export interface VocabularioDaEmpresa {

  lei: string | null;

  rotuloNomeLegal: string;
}


export function dicaDoRelatorio(
  t: (text: string) => string,
  vocabulary: VocabularioDaEmpresa,
): string {
  const field = t(vocabulary.rotuloNomeLegal);
  return (vocabulary.lei ? t(DICA_DO_RELATORIO) : t(DICA_DO_RELATORIO_SEM_LEI))
    .replace("{lei}", vocabulary.lei ?? "")
    .replace("{campo_alto}", field.toUpperCase())
    .replace("{campo}", field);
}
