
export const REPORT_TIP =
  'The {lei} report delivered to the client shows your company\'s {campo_alto}, not the name above — it\'s the legal name that\'s liable for the data. Check the "{campo}" field in Settings → Organization.';


export const REPORT_TIP_WITHOUT_LAW =
  'The report delivered to the client shows your company\'s {campo_alto}, not the name above — it\'s the legal name that\'s liable for the data. Check the "{campo}" field in Settings → Organization.';


export interface VocabularioDaEmpresa {

  lei: string | null;

  rotuloNomeLegal: string;
}


export function reportTip(
  t: (text: string) => string,
  vocabulary: VocabularioDaEmpresa,
): string {
  const field = t(vocabulary.rotuloNomeLegal);
  return (vocabulary.lei ? t(REPORT_TIP) : t(REPORT_TIP_WITHOUT_LAW))
    .replace("{lei}", vocabulary.lei ?? "")
    .replace("{campo_alto}", field.toUpperCase())
    .replace("{campo}", field);
}
