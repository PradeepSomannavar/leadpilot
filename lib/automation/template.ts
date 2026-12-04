import {
  MARCACAO_DE_VARIAVEL,
  chaveDoCampoPersonalizado,
  resolverVariaveis,
  type InstanteDoEnvio,
} from "@/lib/variaveis/resolvedor";


export const MARCACAO = MARCACAO_DE_VARIAVEL;


export { chaveDoCampoPersonalizado };

const ALIASES: Record<string, string> = {
  nome: "contact.name",
  primeiro_nome: "contact.name",
  telefone: "contact.phone_number",
  email: "contact.email",
};


export function marcacaoDoCrm(name: string): boolean {
  return ALIASES[name] !== undefined || name.startsWith("contact.") || name.startsWith("lead.");
}


export function renderTemplate(
  template: string,
  context: Record<string, unknown>,
  formatValue: (value: string) => string = (value) => value,
  now?: InstanteDoEnvio,
): string {
  return resolverVariaveis(template, context, {
    fonte: "automacao",
    quandoVazio: "vazio",
    agora: now,
    formatarValor: formatValue,
  }).texto;
}
