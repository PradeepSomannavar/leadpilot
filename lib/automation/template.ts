import {
  MARCACAO_DE_VARIAVEL,
  chaveDoCampoPersonalizado,
  resolverVariaveis,
  type InstanteDoEnvio,
} from "@/lib/variaveis/resolvedor";

/** A marcação `{{caminho}}`, `{{caminho|"reserva"}}` ou `{{caminho|data}}`. */
export const MARCACAO = MARCACAO_DE_VARIAVEL;

/** Quem mexe em caminho de campo personalizado precisa da mesma regra de chave. */
export { chaveDoCampoPersonalizado };

const ALIASES: Record<string, string> = {
  nome: "contact.name",
  primeiro_nome: "contact.name",
  telefone: "contact.phone_number",
  email: "contact.email",
};

/**
 * A marcação tem dono no CRM (contato ou negócio) — e por isso NÃO se preenche
 * de fora.
 */
export function marcacaoDoCrm(nome: string): boolean {
  return ALIASES[nome] !== undefined || nome.startsWith("contact.") || nome.startsWith("lead.");
}

/** O texto da automação com os dados do contato e do negócio. */
export function renderTemplate(
  template: string,
  context: Record<string, unknown>,
  formatarValor: (valor: string) => string = (valor) => valor,
  agora?: InstanteDoEnvio,
): string {
  return resolverVariaveis(template, context, {
    fonte: "automacao",
    quandoVazio: "vazio",
    agora,
    formatarValor,
  }).texto;
}
