import { createHash, randomBytes } from "node:crypto";

import { type Contexto, ha, semErro } from "../semear-demonstracao";

const tokenId = (n: number) => `0a7c0000-0000-4000-8000-${String(n).padStart(12, "0")}`;

export const TOKEN_DA_LICAO = "Prontuário eletrônico da clínica";

const DAY = 24 * 60;
const hash = () => `\\x${createHash("sha256").update(randomBytes(32)).digest("hex")}`;
const fromNow = (days: number) => new Date(Date.now() + days * DAY * 60_000).toISOString();

export async function semear(c: Contexto) {
  const { db, org, pessoa: person } = c;
  const ids = [1, 2, 3].map(tokenId);

  semErro(await db.from("api_tokens").delete().eq("organization_id", org).in("id", ids), "limpar chaves");
  semErro(await db.from("api_tokens").delete().eq("organization_id", org).eq("name", TOKEN_DA_LICAO), "limpar chave da lição");

  semErro(await db.from("api_tokens").insert([
    {
      id: tokenId(1), name: "Agenda online do site", prefix: "dsk_4f8a21c7",
      scopes: ["mcp:read", "mcp:write", "role:manager"],
      created_at: ha(20 * DAY), last_used_at: ha(15), expires_at: fromNow(160),
    },
    {
      id: tokenId(2), name: "Assistente de IA da recepção", prefix: "dsk_b31e09d4",
      scopes: ["mcp:read", "mcp:write", "role:manager"],
      created_at: ha(8 * DAY), last_used_at: ha(2 * 60), expires_at: null,
    },
    {
      id: tokenId(3), name: "Planilha de pacientes (antiga)", prefix: "dsk_7c55e2a0",
      scopes: ["mcp:read"],
      created_at: ha(90 * DAY), last_used_at: ha(12 * DAY), expires_at: null,
      revoked_at: ha(10 * DAY), revoked_by: person.helena,
    },
  ].map((t) => ({ ...t, organization_id: org, created_by: person.helena, token_hash: hash(), updated_at: t.created_at }))), "chaves");
}
