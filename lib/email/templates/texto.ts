export function preencher(text: string, values: Readonly<Record<string, string>>): string {
  return Object.entries(values).reduce(
    (acc, [key, value]) => acc.split(`{${key}}`).join(value),
    text,
  );
}
