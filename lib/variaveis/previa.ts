import { resolveVariables, type VariableContext } from "./resolvedor";
import type { Resolver } from "./catalogo";

export const EXAMPLE_CONTEXT: VariableContext = {
  nome: "Ana Souza",
  saudacao: "Good afternoon",
  telefone: "+5511999998888",
  email: "ana@exemplo.com",
  contact: { name: "Ana Souza" },
  lead: {
    title: "Pro Plan",
    custom_fields: { servico: "Site institucional", gancho: "from the website" },
  },
  camposDoNegocio: { servico: "Site institucional", gancho: "from the website" },
  camposDoContato: { link_previa: "https://loja.exemplo/previa/ana" },
};

export function textPreview(text: string, source: Resolver): string {
  return resolveVariables(text, EXAMPLE_CONTEXT, {
    fonte: source,
    quandoVazio: "literal",
  }).texto;
}
