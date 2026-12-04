import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import type { SupabaseClient } from "@supabase/supabase-js";

import { aplicarTextoNosFollowups, inboundEhDestaPergunta, textoDoPayloadInbound } from "./aplicar-inbound";

describe("textoDoPayloadInbound", () => {
  it("reads body_preview from database events", () => {
    expect(textoDoPayloadInbound({ body_preview: "  Ian  ", contact_id: "x" })).toBe("Ian");
  });

  it("missing payload text returns empty", () => {
    expect(textoDoPayloadInbound({ contact_id: "x" })).toBe("");
  });

  it("reads raw body when preview is absent", () => {
    expect(textoDoPayloadInbound({ body: "sim" })).toBe("sim");
  });
});

describe("inboundEhDestaPergunta", () => {
  it("previous question's YES does not answer the next wait", () => {
    expect(inboundEhDestaPergunta("2026-08-25T18:11:00.000Z", "2026-08-25T19:18:00.000Z")).toBe(false);
  });

  it("replies after the question count", () => {
    expect(inboundEhDestaPergunta("2026-08-25T19:25:00.000Z", "2026-08-25T19:19:00.000Z")).toBe(true);
  });
});

describe("aplicarTextoNosFollowups — one message, one question", () => {
  const source = () => readFileSync(join(process.cwd(), "lib/followup/aplicar-inbound.ts"), "utf8");

  it("filters waiting_reply through inboundEhDestaPergunta to exclude old text", () => {
    const src = source();
    expect(src).toMatch(/inboundEhDestaPergunta\(enviadaEm, enrollment\.updated_at\)/);
    expect(src).toMatch(/if \(!enviadaEm \|\| !inboundEhDestaPergunta/);
  });

  it("no blind second pass outside loop for confirm/address in one request", () => {
    const src = source();


    const calls = src.match(/await aplicarTextoAosEnrollmentsEmEspera\(/g) ?? [];
    expect(calls.length).toBe(1);
    expect(src).toMatch(/for \(let i = 0; i < 6; i\+\+\) \{[\s\S]*aplicarTextoAosEnrollmentsEmEspera/);
  });
});

function databaseThatNotes(statusFromOrg: string): { admin: SupabaseClient; tabelas: string[] } {
  const tables: string[] = [];
  const admin = {
    from(table: string) {
      tables.push(table);
      const reply =
        table === "organizations" ? { data: { status: statusFromOrg }, error: null } : { data: [], error: null };

      const chains: object = new Proxy(
        {},
        {
          get(_target, method) {
            if (method === "then") {
              return (ok: (r: unknown) => unknown) => Promise.resolve(reply).then(ok);
            }
            if (method === "maybeSingle") {
              return async () => (table === "organizations" ? reply : { data: null, error: null });
            }
            return () => chains;
          },
        },
      );
      return chains;
    },
  } as unknown as SupabaseClient;
  return { admin, tabelas: tables };
}

describe("aplicarTextoNosFollowups — suspended organization", () => {
  const signal = { organizationId: "org-1", contactId: "contato-1", texto: "sim" };

  it("suspended organizations read only status; no enqueue, advance or send", async () => {
    const { admin, tabelas: tablesLocal } = databaseThatNotes("suspended");
    await aplicarTextoNosFollowups(admin, signal);
    expect(tablesLocal).toEqual(["organizations"]);
  });

  it("operating organizations continue contact follow-ups", async () => {
    const { admin, tabelas: tablesLocal2 } = databaseThatNotes("active");
    await aplicarTextoNosFollowups(admin, signal);
    expect(tablesLocal2).toContain("followup_enrollments");
  });
});
