/**
 * Conversão robusta de meta_value / coluna (texto) para número no MySQL, sem
 * novo `?`.
 */
export function precoNumero(colunaReferencia: string): string {
  const limpo = `REGEXP_REPLACE(${colunaReferencia}, '[^0-9.,]', '')`;
  return `
    CASE
      WHEN ${limpo} NOT REGEXP '[0-9]' THEN NULL
      WHEN ${limpo} REGEXP ',[0-9]{1,2}$' THEN CAST(REPLACE(REPLACE(${limpo}, '.', ''), ',', '.') AS DECIMAL(10,2))
      WHEN ${limpo} REGEXP '[.][0-9]{1,2}$' THEN CAST(REPLACE(${limpo}, ',', '') AS DECIMAL(10,2))
      ELSE CAST(REPLACE(REPLACE(${limpo}, '.', ''), ',', '') AS DECIMAL(10,2))
    END`;
}
