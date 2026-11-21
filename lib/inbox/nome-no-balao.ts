/** O NOME DE QUEM ENVIOU DENTRO DO BALÃO (#4031) — só o primeiro nome. */

/** O primeiro nome de `full_name`, ou `null` quando não há nome utilizável. */
export function primeiroNomeDeQuemEnviou(nome: unknown): string | null {
  if (typeof nome !== "string") return null;
  const limpo = nome.trim();
  if (!limpo) return null;
  // `\s+` cobre espaço duplo, tab e quebra de linha — nome colado do cadastro
  // do Google chega com tudo isso.
  const primeiro = limpo.split(/\s+/)[0] ?? "";
  return primeiro.length > 0 ? primeiro : null;
}
