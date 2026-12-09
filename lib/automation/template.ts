import {
  VARIABLE_MARKUP,
  customFieldKey,
  resolveVariables,
  type SendInstant,
} from "@/lib/variables/resolvedor";


export const MARKER = VARIABLE_MARKUP;


export { customFieldKey };

const ALIASES: Record<string, string> = {
  nome: "contact.name",
  primeiro_nome: "contact.name",
  telefone: "contact.phone_number",
  email: "contact.email",
};


export function crmMarker(name: string): boolean {
  return ALIASES[name] !== undefined || name.startsWith("contact.") || name.startsWith("lead.");
}


export function renderTemplate(
  template: string,
  context: Record<string, unknown>,
  formatValue: (value: string) => string = (value) => value,
  now?: SendInstant,
): string {
  return resolveVariables(template, context, {
    fonte: "automacao",
    quandoVazio: "vazio",
    agora: now,
    formatarValor: formatValue,
  }).texto;
}
