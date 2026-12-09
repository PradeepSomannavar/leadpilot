import { contactName } from "@/lib/contacts/rotulo-do-contato";
import type { TemplateMedia } from "@/lib/templates/midias";
import { CONTACT_NAME_VARIABLES } from "@/lib/variables/catalogo";
import { resolveVariables, type SendInstant } from "@/lib/variables/resolvedor";


export interface TemplateContact {
  name?: string | null;

  displayName?: string | null;
}


const VARIABLES_OF_NAME = CONTACT_NAME_VARIABLES;


function nameResolved(contact: TemplateContact): string {
  return contactName({ name: contact.name, display_name: contact.displayName }) ?? "";
}


export function isContactNameMissing(body: string, contact: TemplateContact): boolean {
  if (nameResolved(contact) !== "") return false;
  const { vazias: empty } = resolveVariables(
    body,
    {
      nome: null,
      contact: { name: contact.name, display_name: contact.displayName },
    },
    { fonte: "inbox", quandoVazio: "literal" },
  );
  return VARIABLES_OF_NAME.some((key) => empty.includes(key));
}


export const LITERAL_PLACEHOLDER_REASON =
  "Contact without a name in the CRM: {{nome}}/{{primeiro_nome}} stayed literal in the text. Edit before sending.";


export function literalPlaceholderReason(
  body: string,
  contact: TemplateContact,
): string | null {
  return isContactNameMissing(body, contact) ? LITERAL_PLACEHOLDER_REASON : null;
}


export interface QuickReply {

  id?: string;
  body: string;

  midias?: readonly TemplateMedia[] | null;
}


export function usagePayload(
  template: QuickReply,
  contact: TemplateContact,
  now?: SendInstant,
): { texto: string; midias: TemplateMedia[] } {
  return {
    texto: interpolateTemplate(template.body, contact, now),
    midias: [...(template.midias ?? [])],
  };
}


export function interpolateTemplate(
  body: string,
  contact: TemplateContact,
  now?: SendInstant,
): string {
  return resolveVariables(
    body,
    {
      nome: nameResolved(contact) || null,
      contact: { name: contact.name, display_name: contact.displayName },
    },
    { fonte: "inbox", quandoVazio: "literal", agora: now },
  ).texto;
}
