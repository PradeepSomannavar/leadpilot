import { describe, expect, it } from "vitest";

import { getLeadContext } from "@/lib/agent-engine/edge/crm/get-lead-context";

const KNOBS = { historyLimit: 20, maxTokens: 1_000 };
const ENTRY = { tenantId: "org-1", leadId: "contato-1", fuso: "America/Sao_Paulo" };


function databaseWith(perfil: { name: string | null; display_name: string | null }) {
  return {
    query: async (sql: string) => {
      if (sql.includes("from contacts")) {
        return {
          rows: [
            {
              ...perfil,
              email: null,
              phone_number: "+5532984793302",
              tags: [],
              is_blocked: false,
              source: "whatsapp",
              consent: null,
              is_anonymized: false,
            },
          ],
        };
      }

      return { rows: [] };
    },
  };
}

async function nameInContext(perfil: { name: string | null; display_name: string | null }) {
  const r = await getLeadContext(databaseWith(perfil) as never, {} as never, ENTRY, KNOBS);
  if (!r.ok) throw new Error("o contexto do turno falhou");
  return r.context.contact.name;
}

describe("the shift context calls the customer by the chosen name", () => {
  it("the name on the record beats the name on the WhatsApp profile", async () => {
    expect(await nameInContext({ name: "Kaio Gomes", display_name: "🌸 Kaio" })).toBe("Kaio Gomes");
  });

  it("without a name on the file, the name on the WhatsApp profile appears — it doesn’t disappear", async () => {


    expect(await nameInContext({ name: null, display_name: "Kaio" })).toBe("Kaio");
  });

  it("technical identifier does not become a person's name — the model receives null", async () => {
    expect(await nameInContext({ name: null, display_name: "Contato 543134@lid" })).toBeNull();
  });

  it("technical identifier in the FICHA does not lock the chain: the profile assumes", async () => {


    expect(await nameInContext({ name: "543134@lid", display_name: "Kaio" })).toBe("Kaio");
  });
});
