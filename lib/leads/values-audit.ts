
export const TYPED_FIELDS_WITHOUT_PII = [
  "value_cents",
  "recurring_value_cents",
  "recurring_period",
  "recurring_months",
  "currency",
  "owner_user_id",
  "owner_agent_id",
  "expected_close_date",
] as const;

export interface BeforeAfterValue {
  antes: unknown;
  depois: unknown;
}


export function beforeAfterValues(
  fieldsSentItems: Record<string, unknown>,
  statePrevious: Record<string, unknown>,
  fieldsChanged: readonly string[],
): Record<string, BeforeAfterValue> {
  const values: Record<string, BeforeAfterValue> = {};
  for (const field of TYPED_FIELDS_WITHOUT_PII) {
    if (!fieldsChanged.includes(field)) continue;
    values[field] = {
      antes: statePrevious[field] ?? null,
      depois: fieldsSentItems[field] ?? null,
    };
  }
  return values;
}
