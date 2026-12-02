import fs from "node:fs";
import path from "node:path";

import { describe, expect, it, vi } from "vitest";

import { getLeadContext } from "@/lib/agent-engine/edge/crm/get-lead-context";

const ROOT = process.cwd();
const source = (...parts: string[]) => fs.readFileSync(path.join(ROOT, ...parts), "utf8");
const withoutComments = (src: string) =>
  src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

const BATCH = withoutComments(source("lib", "ai", "rag", "ingest", "conversations.ts"));
const GUARD = withoutComments(source("workers", "ai-response-worker.ts"));
const ROUTE = withoutComments(
  source("app", "api", "v1", "contacts", "[id]", "personal", "route.ts"),
);
const CONTEXT = withoutComments(
  source("lib", "agent-engine", "edge", "crm", "get-lead-context.ts"),
);

describe("RAG never ingests personnel", () => {
  it("batch deletes conversations from personal contacts on read", () => {
    expect(BATCH).toMatch(/semConversasDePessoal/);
    expect(BATCH).toMatch(/\.eq\("is_personal",\s*true\)/);
  });

  it("mark zero usable_for_rag (the past leaves the collection)", () => {
    expect(ROUTE).toMatch(/usable_for_rag/);
    expect(ROUTE).toMatch(/\.update\(\{\s*usable_for_rag:\s*false\s*\}\)/);
  });
});

describe("shift never rotates for staff", () => {
  it("the guard jumps with his own motive, next to the block", () => {
    expect(GUARD).toMatch(/skip\("contact_personal"\)/);
    expect(GUARD).toMatch(/contacts:contact_id\([^)]*is_personal/);
  });

  it("the reason exists in skip's vocabulary", () => {
    const types = withoutComments(source("lib", "ai", "types.ts"));
    expect(types).toMatch(/"contact_personal"/);
  });
});

describe("agent context signals personal", () => {
  it("the payload loads is_personal read immediately", () => {
    expect(CONTEXT).toMatch(/is_personal:\s*contact\.is_personal/);
  });

  it("with personal contact, the context is marked", async () => {
    const db = {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      query: vi.fn(async (sql: string, params: any[]) => {
        if (sql.includes("from contacts")) {
          return {
            rows: [
              {
                name: "Fulano",
                display_name: null,
                email: null,
                phone_number: "+5511999999999",
                tags: [],
                is_blocked: false,
                is_personal: true,
                source: "whatsapp",
                consent: null,
                is_anonymized: false,
              },
            ],
          };
        }
        if (sql.includes("crm_lead_activities")) return { rows: [] };
        if (sql.includes("from messages")) return { rows: [] };
        if (sql.includes("from demandas")) return { rows: [] };
        if (sql.includes("from crm_proposals")) throw new Error("sem propostas aqui");
        if (sql.includes("from crm_leads")) return { rows: [] };
        throw new Error(`query não mockada: ${sql.slice(0, 60)}`);
      }),
    };
    const r = await getLeadContext(
      db as never,
      {} as never,
      {
        tenantId: "11111111-1111-4111-8111-111111111111",
        leadId: "22222222-2222-4222-8222-222222222222",
        conversationId: "33333333-3333-4333-8333-333333333333",
        fuso: "America/Sao_Paulo",
      },
      { historyLimit: 20, maxTokens: 1000 },
    );
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.context.contact.is_personal).toBe(true);
  });
});
