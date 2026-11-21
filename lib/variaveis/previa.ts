/** OS VALORES DE EXEMPLO DA PRÉVIA — dado, não tela. */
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

/** A frase como ela sairia para o contato de exemplo, nesta fonte. */
export function previaDoTexto(texto: string, fonte: Resolvedor): string {
  return resolverVariaveis(texto, CONTEXTO_DE_EXEMPLO, {
    fonte,
    quandoVazio: "literal",
  }).texto;
}
