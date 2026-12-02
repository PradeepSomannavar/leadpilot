import { linksParaExibir } from "@/lib/leads/links-de-contato";
import type { Lead } from "@/lib/types/leads";

type ContactData = Pick<Lead, "contact_phone" | "contact_email" | "contact_links">;


export interface LinhaDoContatoNoQuadro {
  id: string;
  phone_number: string | null;
  email: string | null;
  custom_fields: Record<string, unknown> | null;
  is_anonymized: boolean | null;
}


export function anexarDadosDoContato(leads: Lead[], contacts: LinhaDoContatoNoQuadro[]): Lead[] {
  const byContact = new Map<string, ContactData>();
  for (const contact of contacts) {
    if (contact.is_anonymized) continue;
    const links = linksParaExibir(contact.custom_fields);
    const data: ContactData = {
      ...(contact.phone_number ? { contact_phone: contact.phone_number } : {}),
      ...(contact.email ? { contact_email: contact.email } : {}),
      ...(links.length > 0 ? { contact_links: links } : {}),
    };
    if (Object.keys(data).length > 0) byContact.set(contact.id, data);
  }
  if (byContact.size === 0) return leads;

  return leads.map((lead) => {
    const data = lead.contact_id ? byContact.get(lead.contact_id) : undefined;
    return data ? { ...lead, ...data } : lead;
  });
}
