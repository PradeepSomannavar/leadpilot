import { resolverVariaveis, type ContextoDeVariaveis } from "./resolvedor";
import type { Resolvedor } from "./catalogo";

export const CONTEXTO_DE_EXEMPLO: ContextoDeVariaveis = {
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

export function previaDoTexto(text: string, source: Resolvedor): string {
  return resolverVariaveis(text, CONTEXTO_DE_EXEMPLO, {
    fonte: source,
    quandoVazio: "literal",
  }).texto;
}
