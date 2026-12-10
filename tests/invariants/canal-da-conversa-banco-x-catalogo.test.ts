import { describe, expect, it } from "vitest";

import { sql } from "./psql-transporte";
import { CONVERSATION_CHANNELS } from "@/lib/channels/conversation-channels";


function vocabularyInDatabase(): string[] {
  const output = sql(`
    select pg_get_constraintdef(oid)
      from pg_constraint
     where conrelid = 'public.conversations'::regclass
       and conname = 'conversations_channel_check';
  `).trim();
  const literals = output.match(/'([^']+)'::text/g) ?? [];
  return [...new Set(literals.map((l) => l.replace(/'|::text/g, "")))].sort();
}

describe("conversations.channel: bank × catalog", () => {
  it("the probe actually READS the constraint — without this, a void would pass by agreement", () => {


    expect(vocabularyInDatabase().length).toBeGreaterThan(0);
  });

  it("accepts exactly the channels that the catalog offers", () => {
    const inDatabase = vocabularyInDatabase();
    const inCode = [...CONVERSATION_CHANNELS].sort();

    expect(
      inDatabase,
      "divergência entre o CHECK e o catálogo.\n" +
        `  banco aceita: ${inDatabase.join(", ")}\n` +
        `  catálogo oferece: ${inCode.join(", ")}\n` +
        "Rede com `inbox: true` que o banco não conhece = 23514 num webhook que o " +
        "provedor reentrega, ou seja 500 eterno. Rede no banco que o catálogo não " +
        "oferece = valor morto que ninguém consegue gravar.",
    ).toEqual(inCode);
  });
});
