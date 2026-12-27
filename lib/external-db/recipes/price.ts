
export function numericPrice(columnReference: string): string {
  const clean = `REGEXP_REPLACE(${columnReference}, '[^0-9.,]', '')`;
  return `
    CASE
      WHEN ${clean} NOT REGEXP '[0-9]' THEN NULL
      WHEN ${clean} REGEXP ',[0-9]{1,2}$' THEN CAST(REPLACE(REPLACE(${clean}, '.', ''), ',', '.') AS DECIMAL(10,2))
      WHEN ${clean} REGEXP '[.][0-9]{1,2}$' THEN CAST(REPLACE(${clean}, ',', '') AS DECIMAL(10,2))
      ELSE CAST(REPLACE(REPLACE(${clean}, '.', ''), ',', '') AS DECIMAL(10,2))
    END`;
}
