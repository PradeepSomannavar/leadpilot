import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as PropostaDeDado from "@/lib/contacts/proposta-de-dado";

const { audit, proporDadoDoContato: proporDataContact } = vi.hoisted(() => ({
  audit: vi.fn(async (entry: unknown) => undefined),
  proporDadoDoContato: vi.fn(),
}));
vi.mock("@/lib/audit", () => ({ audit }));
vi.mock("@/lib/contacts/proposta-de-dado", async (original) => ({
  ...(await original<typeof PropostaDeDado>()),
  proporDadoDoContato: proporDataContact,
}));

const { crmProposeContactField } = await import("@/lib/mcp/tools/contacts");

const ORG = "11111111-1111-4111-8111-111111111111";
const CONTACT = "33333333-3333-4333-8333-333333333333";

describe("telephone applied alone: the section is left out of the audit", () => {
  beforeEach(() => {
    audit.mockClear();
    proporDataContact.mockReset();
  });

  it("contact.field_auto_applied stores who, what and when — without the key snippet", async () => {
    proporDataContact.mockResolvedValue({
      criada: false,
      motivo: "aplicado_automaticamente",
      telefone: "+5511999998888",
    });

    await crmProposeContactField.handler(
      {
        contact_id: CONTACT,
        campo: "phone_number",
        valor: "(11) 99999-8888",
        trecho: "meu número é (11) 99999-8888, e estou com dor de dente",
      },
      {
        organizationId: ORG,
        role: "agent",
        actor: { type: "ai_agent", id: "run-1", agent_id: null, role: "agent" },
        apiTokenId: "tok",
        requestId: "req-1",
        supabase: {} as never,
      } as never,
    );


    expect(proporDataContact.mock.calls[0]?.[1]).toMatchObject({
      trecho: "meu número é (11) 99999-8888, e estou com dor de dente",
    });

    expect(audit).toHaveBeenCalledTimes(1);
    const entryLocal = audit.mock.calls[0]?.[0] as {
      action: string;
      metadata: Record<string, unknown>;
    };
    expect(entryLocal.action).toBe("contact.field_auto_applied");
    expect(entryLocal.metadata).toMatchObject({
      campo: "phone_number",
      old_value: null,
      new_value: "+5511999998888",
      automatico: true,
    });
    expect(Object.keys(entryLocal.metadata)).not.toContain("trecho");
  });
});
