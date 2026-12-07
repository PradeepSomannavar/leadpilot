import { createHash, randomBytes } from "node:crypto";

import { type Context, timeAgo, assertNoError } from "../semear-demonstracao";

const tokenId = (n: number) => `0a7c0000-0000-4000-8000-${String(n).padStart(12, "0")}`;

export const LESSON_TOKEN = "Prontuário eletrônico da clínica";

const DAY = 24 * 60;
const hash = () => `\\x${createHash("sha256").update(randomBytes(32)).digest("hex")}`;
const fromNow = (days: number) => new Date(Date.now() + days * DAY * 60_000).toISOString();

export async function seed(c: Context) {
  const { db, org, pessoa: person } = c;
  const ids = [1, 2, 3].map(tokenId);

  assertNoError(await db.from("api_tokens").delete().eq("organization_id", org).in("id", ids), "limpar chaves");
  assertNoError(await db.from("api_tokens").delete().eq("organization_id", org).eq("name", LESSON_TOKEN), "limpar chave da lição");

  assertNoError(await db.from("api_tokens").insert([
    {
      id: tokenId(1), name: "Agenda online do site", prefix: "dsk_4f8a21c7",
      scopes: ["mcp:read", "mcp:write", "role:manager"],
      created_at: timeAgo(20 * DAY), last_used_at: timeAgo(15), expires_at: fromNow(160),
    },
    {
      id: tokenId(2), name: "Assistente de IA da recepção", prefix: "dsk_b31e09d4",
      scopes: ["mcp:read", "mcp:write", "role:manager"],
      created_at: timeAgo(8 * DAY), last_used_at: timeAgo(2 * 60), expires_at: null,
    },
    {
      id: tokenId(3), name: "Planilha de pacientes (antiga)", prefix: "dsk_7c55e2a0",
      scopes: ["mcp:read"],
      created_at: timeAgo(90 * DAY), last_used_at: timeAgo(12 * DAY), expires_at: null,
      revoked_at: timeAgo(10 * DAY), revoked_by: person.helena,
    },
  ].map((t) => ({ ...t, organization_id: org, created_by: person.helena, token_hash: hash(), updated_at: t.created_at }))), "chaves");
}
