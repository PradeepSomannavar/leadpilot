import type { Lead } from "@/lib/types/leads";


export function dadosDoCardParaContato(lead: Pick<Lead, "custom_fields" | "description" | "tags">) {
  const fields = lead.custom_fields ?? {};
  function value(key: string, label: RegExp): string | undefined {
    if (typeof fields[key] === "string" && fields[key].trim()) return fields[key].trim();
    const values = [
      ...new Set(
        (lead.description ?? "")
          .split(/\r?\n/)
          .map((row) => label.exec(row)?.[1]?.trim())
          .filter((v): v is string => !!v),
      ),
    ];

    return values.length === 1 ? values[0] : undefined;
  }
  return {
    email: value("email", /^\s*e-?mail\s*:\s*(.+)$/i),
    phone_number: value(
      "phone_number",
      /^\s*(?:telefone(?: original)?(?: \d+)?|celular|whatsapp)\s*:\s*(.+)$/i,
    ),
    tags: lead.tags,
  };
}
