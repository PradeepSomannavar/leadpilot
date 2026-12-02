const TRIGGER = /^[=+\-@\t\r]/;
const NUMBER = /^[-+]?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?[\]}]*$/;

export function neutralizarFormula(text: string): string {
  return text
    .split(/(?<=[;,\n\r])/)
    .map((excerpt) => (TRIGGER.test(excerpt) && !NUMBER.test(excerpt) ? `'${excerpt}` : excerpt))
    .join("");
}
