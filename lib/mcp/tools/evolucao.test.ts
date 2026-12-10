/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { McpContext } from "../types";
import { crmGetOrgMemory, crmSaveOrgMemory } from "./evolution";

const ORG_ID = "22222222-2222-4222-8222-222222222222";

interface Calls {
  select: string[];
  or: string[];
  insert: Record<string, unknown> | null;
}

function worldOfMemory(opts: { timezone?: string | null; linhas?: unknown[] } = {}) {
  const calls: Calls = { select: [], or: [], insert: null };

  const supabase: any = {
    from(table: string) {
      if (table === "organizations") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: { timezone: opts.timezone ?? null }, error: null }),
            }),
          }),
        };
      }
      if (table !== "org_memory_entries") throw new Error(`tabela inesperada: ${table}`);
      const b: any = {
        select(cols: string) {
          calls.select.push(cols);
          return b;
        },
        insert(payload: Record<string, unknown>) {
          calls.insert = payload;
          return b;
        },
        eq() {
          return b;
        },
        or(expr: string) {
          calls.or.push(expr);
          return b;
        },
        order() {
          return b;
        },
        limit() {
          return Promise.resolve({ data: opts.linhas ?? [], error: null });
        },
        single() {
          return Promise.resolve({
            data: { id: "e1", title: "Schedule", status: "active", created_at: "2026-10-26T10:00:00Z", valid_until: "2026-11-01" },
            error: null,
          });
        },
      };
      return b;
    },
  };

  const ctx = { organizationId: ORG_ID, supabase } as unknown as McpContext;
  return { ctx, chamadas: calls };
}

beforeEach(() => {
  vi.useFakeTimers();


  vi.setSystemTime(new Date("2026-10-27T02:00:00.000Z"));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("crm_get_org_memory and the prazo of the aprendizado", () => {
  it("filtra by the data of HOJE in the fuso of the organizaçãthe, nãthe in UTC", async () => {
    const { ctx, chamadas: calls } = worldOfMemory({ timezone: "America/Sao_Paulo" });

    await crmGetOrgMemory.handler({ limite: 20 }, ctx);

    expect(calls.or).toEqual(["valid_until.is.null,valid_until.gte.2026-10-26"]);
  });

  it("organizaçãthe without fuso configurado cai in the padrãthe of the produto", async () => {
    const { ctx, chamadas: calls } = worldOfMemory({ timezone: null });

    await crmGetOrgMemory.handler({ limite: 20 }, ctx);

    expect(calls.or).toEqual(["valid_until.is.null,valid_until.gte.2026-10-26"]);
  });

  it("traz the data for the agent saber até when the anotaçãthe counts", async () => {
    const { ctx, chamadas: calls } = worldOfMemory({ linhas: [] });

    await crmGetOrgMemory.handler({ limite: 20 }, ctx);

    expect(calls.select[0]).toContain("valid_until");
  });
});

describe("crm_save_org_memory and the prazo of the aprendizado", () => {
  it("writes the prazo when the IA informa the último day", async () => {
    const { ctx, chamadas: calls } = worldOfMemory();

    await crmSaveOrgMemory.handler(
      { titulo: "Programação da semana", corpo: "Sexta: Fulano. Sábado: Beltrano.", valido_ate: "2026-11-01" },
      ctx,
    );

    expect(calls.insert).toMatchObject({ valid_until: "2026-11-01", source: "agent", status: "active" });
  });

  it("without prazo, writes null — the comportamento of before continues igual", async () => {
    const { ctx, chamadas: calls } = worldOfMemory();

    await crmSaveOrgMemory.handler({ titulo: "Regra da casa", corpo: "Nunca prometa desconto sem confirmar." }, ctx);

    expect(calls.insert).toHaveProperty("valid_until", null);
  });
});
