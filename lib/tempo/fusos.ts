/** Os fusos horários que a tela oferece — e a checagem de que o fuso EXISTE. */

/** Fusos oferecidos, agrupados pelo que este público usa. */
export const FUSOS_OFERECIDOS: { codigo: string; rotulo: string }[] = [
  { codigo: "America/Asuncion", rotulo: "Asunción (Paraguay)" },
  { codigo: "America/Argentina/Buenos_Aires", rotulo: "Buenos Aires (Argentina)" },
  { codigo: "America/Montevideo", rotulo: "Montevideo (Uruguay)" },
  { codigo: "America/Santiago", rotulo: "Santiago (Chile)" },
  { codigo: "America/La_Paz", rotulo: "La Paz (Bolivia)" },
  { codigo: "America/Lima", rotulo: "Lima (Peru)" },
  { codigo: "America/Bogota", rotulo: "Bogotá (Colombia)" },
  { codigo: "America/Guayaquil", rotulo: "Quito and Guayaquil (Ecuador)" },
  { codigo: "America/Mexico_City", rotulo: "Mexico City (Mexico)" },
  { codigo: "America/Sao_Paulo", rotulo: "São Paulo (Brazil)" },
  { codigo: "America/Manaus", rotulo: "Manaus (Brazil)" },
  { codigo: "America/Belem", rotulo: "Belém (Brazil)" },
  { codigo: "America/Recife", rotulo: "Recife (Brazil)" },
  { codigo: "America/Fortaleza", rotulo: "Fortaleza (Brazil)" },
  // Fora da América do Sul, e de propósito: quem instala em Angola fala
  // português e usava a lista inteira errada.
  { codigo: "Africa/Luanda", rotulo: "Luanda (Angola)" },
  // Mesmo motivo, em Portugal: sem Lisboa, quem opera lá ficava entre um fuso
  // do Brasil e UTC — e UTC erra uma hora no verão europeu.
  { codigo: "Europe/Lisbon", rotulo: "Lisbon (Portugal)" },
  // O onboarding já oferecia estes (`FUSOS_DO_ONBOARDING`, abaixo) e esta lista
  // não:
  { codigo: "America/Cuiaba", rotulo: "Cuiabá (Brazil)" },
  { codigo: "America/Rio_Branco", rotulo: "Rio Branco (Brazil)" },
  { codigo: "Europe/Madrid", rotulo: "Madrid (Spain)" },
  { codigo: "Europe/Rome", rotulo: "Rome (Italy)" },
  { codigo: "America/New_York", rotulo: "New York (USA)" },
  { codigo: "America/Los_Angeles", rotulo: "Los Angeles (USA)" },
  { codigo: "UTC", rotulo: "UTC" },
];

/**
 * Os fusos do primeiro acesso (`app/onboarding/welcome/_form.tsx`), escritos
 * como a pessoa reconhece — a cidade e a região, não o identificador.
 */
export const FUSOS_DO_ONBOARDING: { id: string; cidade: string }[] = [
  { id: "America/Sao_Paulo", cidade: "São Paulo, Rio, Brasília, South and Southeast" },
  { id: "America/Recife", cidade: "Recife, Salvador, Fortaleza, and Northeast" },
  { id: "America/Belem", cidade: "Belém and Pará" },
  { id: "America/Manaus", cidade: "Manaus and Amazonas" },
  { id: "America/Cuiaba", cidade: "Cuiabá and Mato Grosso" },
  { id: "America/Rio_Branco", cidade: "Rio Branco and Acre" },
  // A América hispânica, porque a empresa nasce no fuso de quem se cadastra
  // (`lib/auth/perfil-da-empresa-nova.ts`):
  { id: "America/Asuncion", cidade: "Asunción" },
  { id: "America/Argentina/Buenos_Aires", cidade: "Buenos Aires" },
  { id: "America/Montevideo", cidade: "Montevideo" },
  { id: "America/Santiago", cidade: "Santiago" },
  { id: "America/La_Paz", cidade: "La Paz" },
  { id: "America/Lima", cidade: "Lima" },
  { id: "America/Bogota", cidade: "Bogotá" },
  { id: "America/Guayaquil", cidade: "Quito and Guayaquil" },
  { id: "America/Mexico_City", cidade: "Mexico City" },
  { id: "Europe/Lisbon", cidade: "Lisbon" },
  { id: "Europe/Madrid", cidade: "Madrid" },
  { id: "Europe/Rome", cidade: "Rome" },
  { id: "America/New_York", cidade: "New York" },
  { id: "America/Los_Angeles", cidade: "Los Angeles" },
  { id: "UTC", cidade: "Other (universal time)" },
];

/** O fuso de quem ainda não escolheu — e o mesmo valor das outras duas pontas: */
export const FUSO_PADRAO = "America/Sao_Paulo";

/** O runtime consegue usar este fuso? */
export function fusoValido(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

/** O primeiro fuso utilizável da lista — e `FUSO_PADRAO` quando nenhum serve. */
export function fusoUtilizavel(...candidatos: (string | null | undefined)[]): string {
  for (const bruto of candidatos) {
    const tz = bruto?.trim() ?? "";
    if (tz !== "" && fusoValido(tz)) return tz;
  }
  return FUSO_PADRAO;
}

/**
 * O fuso INICIAL de um formulário que só oferece `FUSOS_OFERECIDOS` (um
 * <select>): o da organização, se estiver entre as opções; senão `FUSO_PADRAO`.
 */
export function fusoOferecidoOuPadrao(tz: string | null | undefined): string {
  const candidato = tz?.trim() ?? "";
  return FUSOS_OFERECIDOS.some((f) => f.codigo === candidato) ? candidato : FUSO_PADRAO;
}

/**
 * O fuso dito como gente fala, para a tela: "Manaus" de `America/Manaus`,
 * "Buenos Aires" de `America/Argentina/Buenos_Aires`.
 */
export function cidadeDoFuso(timezone: string): string {
  const ultimo = timezone.split("/").at(-1) ?? timezone;
  return ultimo.replace(/_/g, " ");
}
