

export function quotarIdentificadorMysql(name: string): string {
  return `\`${name.replace(/`/g, "``")}\``;
}

export function escaparLikeMysql(value: string): string {
  return value.replace(/!/g, "!!").replace(/%/g, "!%").replace(/_/g, "!_");
}
