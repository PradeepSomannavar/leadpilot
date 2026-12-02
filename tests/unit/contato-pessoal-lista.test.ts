import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { ApiError } from "@/lib/api/types";
import { getConversationHandler } from "@/app/api/v1/conversations/_handler";
import { listMessagesHandler } from "@/app/api/v1/messages/_handler";

const ROOT = process.cwd();
const source = (...parts: string[]) => fs.readFileSync(path.join(ROOT, ...parts), "utf8");
const withoutComments = (src: string) =>
  src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

const LIST = withoutComments(source("app", "api", "v1", "conversations", "_handler.ts"));
const ACCOUNTS = withoutComments(source("app", "api", "v1", "conversations", "counts", "route.ts"));
const HISTORY = withoutComments(source("app", "api", "v1", "messages", "_handler.ts"));

describe("inbox list hides personal (criterion 1)", () => {
  it("the main query excludes personal contacts", () => {
    expect(LIST).toMatch(/idsDeContatosPessoais/);
    expect(LIST).toMatch(/\.not\("contact_id",\s*"in"/);
  });

  it("the ids primitive is the same as the search (just one ruler)", () => {
    expect(LIST).toMatch(/export async function idsDeContatosPessoais/);
    expect(LIST).toMatch(/\.eq\("is_personal",\s*true\)/);
  });
});

describe("zero search for personnel (criterion 2: name, telephone number and preview)", () => {
  it("contacts subquery filters personal", () => {
    expect(LIST).toMatch(/\.eq\("is_personal",\s*false\)/);
  });

  it("the preview is still covered by the .not of the main query", () => {


    expect(LIST).toMatch(/\.not\("contact_id",\s*"in"/);
  });
});

describe("count drops along with the list (criterion 3)", () => {
  it("every count is born with the same exclusion", () => {
    expect(ACCOUNTS).toMatch(/idsDeContatosPessoais/);
    expect(ACCOUNTS).toMatch(/\.not\("contact_id",\s*"in"/);
  });
});

describe("direct link and history refuse (defense in depth)", () => {
  interface EloReading {
    eq(column: string, value: unknown): EloReading;
    limit(n: number): EloReading;
    maybeSingle(): Promise<{ data: unknown; error: null }>;
  }
  function database(conversation: unknown) {
    const q: EloReading = {
      eq: () => q,
      limit: () => q,
      async maybeSingle() {
        return { data: conversation, error: null };
      },
    };
    return { from: () => ({ select: () => q }) } as never;
  }
  function databaseHistory(personal: boolean) {
    const q: EloReading & {
      then(ok: (v: { data: unknown[]; error: null }) => unknown): unknown;
    } = {
      eq: () => q,
      limit: () => q,
      async maybeSingle() {
        return { data: null, error: null };
      },
      then(ok) {
        return Promise.resolve(
          ok({ data: [{ contact_id: "ct-1", is_personal: personal }], error: null }),
        );
      },
    };
    return { from: () => ({ select: () => q }) } as never;
  }

  const ctx = {
    organization_id: "11111111-1111-4111-8111-111111111111",
    requestId: "req-1",
    idioma: "pt-BR",
    actor: { type: "user", id: "user-1" },
  } as never;

  const conversationPersonal = {
    id: "conversa-1",
    organization_id: "11111111-1111-4111-8111-111111111111",
    contacts: { is_personal: true },
  };
  const conversationNormal = {
    id: "conversa-1",
    organization_id: "11111111-1111-4111-8111-111111111111",
    contacts: { is_personal: false },
  };

  it("GET from personal conversation gives 404 (even disappears via direct link)", async () => {
    const err = await getConversationHandler(database(conversationPersonal), ctx, "conversa-1").catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(404);
    expect((err as ApiError).code).toBe("not_found");
  });

  it("GET from normal conversation keeps opening", async () => {
    const conv = await getConversationHandler(database(conversationNormal), ctx, "conversa-1");
    expect((conv as { id: string }).id).toBe("conversa-1");
  });

  it("Personal conversation history is declined with the same 404", async () => {
    const err = await listMessagesHandler(databaseHistory(true), ctx, "conversa-1", {
      limit: 50,
    } as never).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(404);
  });

  it("the history cut is in the source (two flat queries, first of all)", () => {
    expect(HISTORY).toMatch(/\.select\("contact_id"\)/);
    expect(HISTORY).toMatch(/\.select\("is_personal"\)/);
  });
});
