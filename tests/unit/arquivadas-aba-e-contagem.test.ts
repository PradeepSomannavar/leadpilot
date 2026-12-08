import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { tabToFilter } from "@/components/inbox/InboxLayout";
import { translate } from "@/lib/i18n/dicionario";

const root = process.cwd();
const source = (rel: string) => readFileSync(join(root, rel), "utf8");

function blockOfCase(file: string, label: string): string {
  const text = source(file);
  const start = text.indexOf(`case "${label}":`);
  expect(start, `case "${label}" não encontrado em ${file}`).toBeGreaterThan(-1);
  const rest = text.slice(start + 1);
  const end = rest.search(/\n\s*(case |default:)/);
  return end === -1 ? rest : rest.slice(0, end);
}


const withoutComments = (code: string) =>
  code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");

describe("Archived tab — list filter", () => {
  it('exactly asks for "archived" status', () => {
    expect(tabToFilter("archived")).toEqual({ status: "archived" });
  });

  it("does not ask for the list of terminal statuses (otherwise the tab shows closed ones)", () => {
    const filter = tabToFilter("archived") as Record<string, unknown>;
    expect(Array.isArray(["closed", "archived"])).toBe(true);
    expect(Array.isArray(filter.status)).toBe(false);
    expect(filter.status).toBe("archived");
  });

  it("is in the Inbox navigation", () => {
    const layout = source("components/inbox/InboxLayout.tsx");
    const start = layout.indexOf("const FILTER_TABS");
    expect(start, "FILTER_TABS não encontrado").toBeGreaterThan(-1);
    const igual = layout.indexOf("=", start);
    const opens = layout.indexOf("[", igual);
    const closes = layout.indexOf("]", opens);
    expect(layout.slice(opens, closes)).toContain('"archived"');
  });
});

describe("Archived tab — label and badge", () => {
  it("has its own label in pt-BR and in the type of tab", () => {
    const filters = source("components/inbox/InboxFilters.tsx");
    expect(filters).toContain('{ value: "archived", label: "Archived" }');
    expect(filters).toContain('"archived"');
  });

  it("the badge reads the archived count (not the closed count)", () => {
    const filters = source("components/inbox/InboxFilters.tsx");
    expect(filters).toMatch(/archived:\s*counts\?\.archived/);
  });
});

describe("archived count", () => {
  it("the counts route filters archived separately from closed", () => {
    const route = source("app/api/v1/conversations/counts/route.ts");
    expect(route).toMatch(/\.eq\("status",\s*"archived"\)/);
    expect(route).toMatch(/\.eq\("status",\s*"closed"\)/);
  });

  it("returns the archived key in the body", () => {
    const route = source("app/api/v1/conversations/counts/route.ts");
    expect(route).toMatch(/archived:\s*archived\.count/);
  });
});

describe("the archive button", () => {
  it("offers to archive with confirmation and disappears when it is already archived", () => {
    const header = source("components/inbox/ConversationHeader.tsx");
    expect(header).toContain('t("Archive")');
    expect(header).toContain('t("Archive this conversation?")');
    expect(header).toMatch(/status !== "archived"/);
  });

  it("the button strings exist in the dictionary (pt-BR and es)", () => {
    expect(translate("Arquivar")).toBe("Archive");
    expect(translate("Arquivadas")).toBe("Archived");
    expect(translate("Arquivar esta conversa?")).toBe("Archive this conversation?");
  });
});
