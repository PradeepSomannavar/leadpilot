import { nomeDoContato } from "@/lib/contacts/rotulo-do-contato";
import type { MidiaDeTemplate } from "@/lib/templates/midias";
import { VARIAVEIS_DE_NOME_DO_CONTATO } from "@/lib/variaveis/catalogo";
import { resolverVariaveis, type InstanteDoEnvio } from "@/lib/variaveis/resolvedor";


export interface TemplateContact {
  name?: string | null;

  displayName?: string | null;
}


const VARIABLES_OF_NAME = VARIAVEIS_DE_NOME_DO_CONTATO;


function nameResolved(contact: TemplateContact): string {
  return nomeDoContato({ name: contact.name, display_name: contact.displayName }) ?? "";
}


export function faltouNomeDeContato(body: string, contact: TemplateContact): boolean {
  if (nameResolved(contact) !== "") return false;
  const { vazias: empty } = resolverVariaveis(
    body,
    {
      nome: null,
      contact: { name: contact.name, display_name: contact.displayName },
    },
    { fonte: "inbox", quandoVazio: "literal" },
  );
  return VARIABLES_OF_NAME.some((key) => empty.includes(key));
}


export const MOTIVO_CURINGA_LITERAL =
  "Contact without a name in the CRM: {{nome}}/{{primeiro_nome}} stayed literal in the text. Edit before sending.";


export function motivoDoCuringaLiteral(
  body: string,
  contact: TemplateContact,
): string | null {
  return faltouNomeDeContato(body, contact) ? MOTIVO_CURINGA_LITERAL : null;
}


export interface RespostaRapida {

  id?: string;
  body: string;

  midias?: readonly MidiaDeTemplate[] | null;
}


export function payloadDeUso(
  template: RespostaRapida,
  contact: TemplateContact,
  now?: InstanteDoEnvio,
): { texto: string; midias: MidiaDeTemplate[] } {
  return {
    texto: interpolateTemplate(template.body, contact, now),
    midias: [...(template.midias ?? [])],
  };
}


export function interpolateTemplate(
  body: string,
  contact: TemplateContact,
  now?: InstanteDoEnvio,
): string {
  return resolverVariaveis(
    body,
    {
      nome: nameResolved(contact) || null,
      contact: { name: contact.name, display_name: contact.displayName },
    },
    { fonte: "inbox", quandoVazio: "literal", agora: now },
  ).texto;
}
