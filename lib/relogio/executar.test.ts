import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

import type { TickDeps } from "@/lib/followup/engine";

import { aplicarRespostasQueChegaram } from "./executar";

type Row = Record<string, unknown>;

function databaseInMemory(enrollments: Row[]): { admin: SupabaseClient; chamadas: string[] } {
  const calls: string[] = [];
  const admin = {
    from(table: string) {
      const filters: Array<(l: Row) => boolean> = [];
      let limit = Infinity;
      let embedsOrganizationInner = false;
      const rows = () =>
        (table === "followup_enrollments" ? enrollments : []).filter((l) => filters.every((f) => f(l))).slice(0, limit);
      const chains: object = new Proxy(
        {},
        {
          get(_target, method) {
            if (method === "then") {
              return (ok: (r: unknown) => unknown) => Promise.resolve({ data: rows(), error: null }).then(ok);
            }
            if (method === "maybeSingle") return async () => ({ data: null, error: null });
            return (...args: unknown[]) => {
              calls.push(`${table}.${String(method)}(${args.map((a) => JSON.stringify(a)).join(",")})`);
              const [column, value] = args as [string, unknown];
              if (method === "select" && /organizations[^,(]*!inner\(/.test(String(column))) embedsOrganizationInner = true;
              if (method === "limit") limit = column as unknown as number;
              if (method === "in") filters.push((l) => !(column in l) || (value as unknown[]).includes(l[column]));
              if (method === "eq" && column === "organizations.status") {
                if (embedsOrganizationInner) filters.push((l) => (l.organizations as { status?: string }).status === value);
              } else if (method === "eq") {
                filters.push((l) => !(column in l) || l[column] === value);
              }
              return chains;
            };
          },
        },
      );
      return chains;
    },
  } as unknown as SupabaseClient;
  return { admin, chamadas: calls };
}

const enrollment = (id: string, org: string, orgStatus: string): Row => ({
  id,
  organization_id: org,
  contact_id: `contato-${id}`,
  status: "waiting_reply",
  organizations: { status: orgStatus },
});

describe("Clock — received replies", () => {
  it("Inactive organizations are excluded from waiting_reply scans without URL ID lists", async () => {
    const { admin, chamadas: callsLocal } = databaseInMemory([enrollment("e-parada", "org-parada", "suspended")]);
    await aplicarRespostasQueChegaram(admin, {} as TickDeps);
    expect(callsLocal.some((c) => c.startsWith("organizations."))).toBe(false);
    expect(callsLocal.some((c) => c.includes(".not("))).toBe(false);
    expect(callsLocal.some((c) => c.startsWith("messages."))).toBe(false);
  });

  it("⭐ 40 inactive-organization enrollments do not block operational organizations; filtering precedes limit", async () => {
    const inactiveItems = Array.from({ length: 40 }, (_, i) => enrollment(`e-parada-${i}`, "org-parada", "suspended"));
    const { admin, chamadas: callsLocal2 } = databaseInMemory([...inactiveItems, enrollment("e-ativa", "org-operante", "active")]);
    await aplicarRespostasQueChegaram(admin, {} as TickDeps);
    expect(callsLocal2).toContain(`messages.eq("organization_id","org-operante")`);
    expect(callsLocal2).not.toContain(`messages.eq("organization_id","org-parada")`);
  });
});
