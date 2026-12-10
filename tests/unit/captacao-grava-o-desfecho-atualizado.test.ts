// @vitest-environment node










import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  linhas: [] as Array<Record<string, unknown>>,

  erro: null as { code: string; message: string } | null,
}));

import { recordLeadCapture } from "@/lib/webhooks/lead-capture";

type AdminTest = Parameters<typeof recordLeadCapture>[0];


function customer(): AdminTest {
  return {
    from: () => ({
      insert: async (row: Record<string, unknown>) => {
        h.linhas.push(row);
        const error = h.erro;
        h.erro = null;
        return { error: error };
      },
    }),
  } as unknown as AdminTest;
}

const CAPTURE = {
  organizationId: "org-1",
  webhookSourceId: "fonte-1",
  sourceName: "Integração do diagnóstico",
  leadId: "lead-1",
  contactId: "contato-1",
} as const;

beforeEach(() => {
  h.linhas.length = 0;
  h.erro = null;
});

describe("the updated outcome reaches the bank via the direct route (#2316)", () => {
  it("⭐ ONE insertion, already with `atualizado` — there is no longer a bridge to `duplicado`", async () => {
    await recordLeadCapture(customer(), { ...CAPTURE, outcome: "atualizado" });

    expect(h.linhas.map((l) => l.outcome)).toEqual(["atualizado"]);
    expect(h.linhas[0]).toMatchObject({ lead_id: "lead-1", contact_id: "contato-1" });
  });

  it("the other outcomes follow in a single insertion, with the contact link", async () => {
    for (const outcome of ["criado", "duplicado", "recusado"] as const) {
      h.linhas.length = 0;
      await recordLeadCapture(customer(), { ...CAPTURE, outcome });
      expect(h.linhas.map((l) => l.outcome)).toEqual([outcome]);
      expect(h.linhas[0]).toMatchObject({ contact_id: "contato-1" });
    }
  });

  it("bank refusal does not launch and is not rewritten with another outcome", async () => {
    h.erro = { code: "42501", message: "permission denied" };

    await expect(
      recordLeadCapture(customer(), { ...CAPTURE, outcome: "atualizado" }),
    ).resolves.toBeUndefined();

    expect(h.linhas.map((l) => l.outcome), "sem ponte: uma linha só").toEqual(["atualizado"]);
  });

  it("CHECK violation (23514) also does not become a second line or exception", async () => {
    h.erro = {
      code: "23514",
      message:
        'new row for relation "webhook_lead_captures" violates check constraint "webhook_lead_captures_outcome_check"',
    };

    await expect(
      recordLeadCapture(customer(), { ...CAPTURE, outcome: "atualizado" }),
    ).resolves.toBeUndefined();

    expect(h.linhas.map((l) => l.outcome)).toEqual(["atualizado"]);
  });
});
