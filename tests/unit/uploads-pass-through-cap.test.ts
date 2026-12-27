import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROUTES = [
  "products/[id]/ai-presentation/audio",
  "products/[id]/fotos",
  "conversations/[id]/media",
  "conversations/[id]/notes/media",
  "message-templates/[id]/midias",
  "settings/sons",
  "ai/skills/import",
  "prospecting/importar",
  "ai/knowledge/sources/upload",
  "contacts/import",
  "imports",
  "leads/[id]/attachments",
  "leads/import",
  "marca/logo",
  "products/import",
  "settings/proposal-templates/importar",
  "message-templates/importar",
  "ai/followup-flows/import",
];

describe("upload routes read the body through the ceiling", () => {
  it.each(ROUTES)("%s", (route) => {
    const source = readFileSync(join(process.cwd(), "app/api/v1", route, "route.ts"), "utf8");
    const post = source.slice(source.indexOf("export async function POST"));
    const ceiling = post.search(/readSizeLimitedBody\((req|request),/);
    const reading = post.search(/\.(formData|text)\(\)/);
    expect(ceiling).toBeGreaterThan(-1);
    expect(reading).toBeGreaterThan(ceiling);
    expect(post).not.toMatch(/\b(req|request)\.(formData|text|arrayBuffer|blob)\(\)/);
    expect(post).not.toMatch(/headers\.get\("content-length"\)/);
  });
});
