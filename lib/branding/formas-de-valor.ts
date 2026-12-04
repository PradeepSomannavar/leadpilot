


/** `--nome-do-token`. Sem maiúscula, sem escape, sem espaço. */
const TOKEN_NAME = /^--[a-z][a-z0-9-]*$/;


const SHAPES_OF_VALUE: readonly RegExp[] = [
  /^#[0-9a-f]{3}$/i,
  /^#[0-9a-f]{6}$/i,
  /^rgb\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*\)$/,
  /^rgba\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*(?:0|1|0?\.\d{1,4})\s*\)$/,
  /^var\(--[a-z][a-z0-9-]*\)$/,
];

export function ehNomeDeToken(value: string): boolean {
  return TOKEN_NAME.test(value);
}

export function ehFormaDeValorPermitida(value: string): boolean {
  return SHAPES_OF_VALUE.some((shape) => shape.test(value));
}
