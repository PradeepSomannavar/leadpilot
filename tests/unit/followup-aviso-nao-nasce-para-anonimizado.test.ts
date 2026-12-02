import { describe, expect, it } from "vitest";

import { createSupabaseAdminClient } from "@/lib/followup/engine";
import type { AvisoRecuperacaoEsgotada } from "@/lib/followup/no-show-recuperacao-esgotada";

const ORG = "22222222-2222-4222-8222-222222222222";
const CONTACT = "33333333-3333-4333-8333-333333333333";
const COMMITMENT = "55555555-5555-4555-8555-555555555555";
const REGISTRATION = "66666666-6666-4666-8666-666666666666";

const NOTICE: AvisoRecuperacaoEsgotada = {
  organization_id: ORG,
  appointment_id: COMMITMENT,
  appointment_revision: 3,
  ref_enrollment_id: REGISTRATION,
};

interface Write {
  tabela: string;
  linha: Record<string, unknown>;
}

function customer(options: {
  compromisso?: { contact_id: string | null } | null;
  contato?: { is_anonymized: boolean | null } | null;
  erroNaLeitura?: boolean;
}) {
  const inserted: Write[] = [];
  const columnsRead: string[] = [];
  const queries: string[] = [];

  const q = {
    select: (columns: string) => {
      queries.push(columns);
      return q;
    },
    eq: () => q,
    maybeSingle: async () => {
      if (options.erroNaLeitura) return { data: null, error: { message: "permissão negada" } };
      const last = queries[queries.length - 1] ?? "";
      if (last.includes("contact_id")) return { data: options.compromisso ?? null, error: null };
      return { data: options.contato ?? null, error: null };
    },
    insert: async (row: Record<string, unknown>) => {
      inserted.push({ tabela: "agent_inbox_items", linha: row });
      return { error: null };
    },
  };

  const customer = {
    from: (table: string) => {
      columnsRead.push(table);
      return q;
    },

    rpc: async () => ({ data: null, error: null }),
  };

  return { cliente: customer, inseridos: inserted, colunasLidas: columnsRead };
}

async function open(target: ReturnType<typeof customer>): Promise<void> {
  const admin = createSupabaseAdminClient(target.cliente as never);
  await admin.abrirAvisoRecuperacaoEsgotada?.(NOTICE);
}

describe("the fourth door of the recovery notice", () => {
  it("⭐ anonymized contact does NOT generate a warning — the link does not resurrect", async () => {
    const target = customer({
      compromisso: { contact_id: CONTACT },
      contato: { is_anonymized: true },
    });

    await open(target);

    expect(
      target.inseridos,
      "o aviso nasceu apontando para o compromisso que a anonimização desligou",
    ).toEqual([]);
  });

  it("⭐ common contact generates the usual warning — the guard does not close the door on those who did not exercise their right", async () => {
    const target = customer({
      compromisso: { contact_id: CONTACT },
      contato: { is_anonymized: false },
    });

    await open(target);

    expect(target.inseridos).toHaveLength(1);
    expect(target.inseridos[0]!.linha).toMatchObject({
      organization_id: ORG,
      kind: "appointment_recovery_review",
      ref_kind: "appointment",
      ref_id: COMMITMENT,
      appointment_revision: 3,
    });
  });

  it("the check consults the anonymization of the COMMITMENT contact", async () => {
    const target = customer({
      compromisso: { contact_id: CONTACT },
      contato: { is_anonymized: false },
    });

    await open(target);

    expect(target.colunasLidas).toContain("calendar_appointments");
    expect(target.colunasLidas).toContain("contacts");
  });

  it("failed reading becomes an error — doubt does not become a warning", async () => {
    const target = customer({ erroNaLeitura: true });

    await expect(open(target)).rejects.toThrow();
    expect(target.inseridos).toEqual([]);
  });
});
