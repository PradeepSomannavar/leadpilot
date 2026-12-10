import fs from "node:fs";
import path from "node:path";

import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const HANDLER = path.join(ROOT, "app", "api", "v1", "conversations", "_handler.ts");


const MURO_OF_GATEWAY = 8_192;

function sourceOfHandler(): string {
  return fs.readFileSync(HANDLER, "utf8");
}

function readNumber(name: string): number {
  const m = new RegExp(`${name} = ([\\d_]+)`).exec(sourceOfHandler());
  if (!m) throw new Error(`não achei ${name} no handler — o gate ficou cego`);
  return Number(m[1]!.replace(/_/g, ""));
}


function selectCols(): string {
  const m = /const SELECT_COLS = `([\s\S]*?)`/.exec(sourceOfHandler());
  if (!m) throw new Error("não achei SELECT_COLS no handler — o gate ficou cego");
  return m[1]!;
}

const uuid = (i: number) => `${String(i).padStart(8, "0")}-1111-4111-8111-111111111111`;


async function urlOfSearch(n: number): Promise<string> {
  let capturada = "";
  const sb = createClient("http://127.0.0.1:54321", "x".repeat(200), {
    global: {
      fetch: async (u: RequestInfo | URL) => {
        capturada = String(u);
        throw new Error("interrompido de propósito — só queremos a URL");
      },
    },
  });
  const ids = Array.from({ length: n }, (_, i) => uuid(i));
  try {
    await sb
      .from("conversations")
      .select(selectCols())
      .eq("organization_id", uuid(999))
      .or(`last_message_preview.ilike.*ana*,contact_id.in.(${ids.join(",")})`)
      .order("last_message_at", { ascending: false })
      .limit(31);
  } catch {
    /* expected: the fetch double always throws after capturing */
  }
  return capturada;
}

describe("Inbox search does not populate PostgREST URL", () => {
  it("the probe actually builds the URL — positive control", async () => {


    const u = await urlOfSearch(3);
    expect(u, "a URL não foi capturada — a sonda está cega").toContain("/rest/v1/conversations");
    expect(u).toContain("contact_id.in.");
    expect(u.length).toBeGreaterThan(500);
  });

  it("the probe SEES the burst when it exists — positive control", async () => {


    const u = await urlOfSearch(200);
    expect(
      u.length,
      "200 ids deixaram de estourar o muro — reveja o número, não apague o teste",
    ).toBeGreaterThan(MURO_OF_GATEWAY);
  });

  it("in the configured ceiling, the URL is BELOW the gateway wall", async () => {
    const ceiling = readNumber("TETO_DE_CONTATOS_NA_BUSCA");
    const u = await urlOfSearch(ceiling);
    expect(
      u.length,
      `com ${ceiling} ids a URL tem ${u.length} B e o gateway corta em ${MURO_OF_GATEWAY} B. ` +
        "Kong devolve 414, o handler transforma em 500, e o Inbox para de abrir " +
        "numa busca por nome comum. Baixe TETO_DE_CONTATOS_NA_BUSCA.",
    ).toBeLessThan(MURO_OF_GATEWAY);
  });

  it("even spending the entire BUDGET on ids, the URL is below the wall", async () => {


    const budget = readNumber("ORCAMENTO_DE_IDS_NA_URL");
    const fit = Math.floor(budget / (uuid(0).length + 1));
    const u = await urlOfSearch(fit);
    expect(
      u.length,
      `o orçamento de ${budget} B para ids permite ${fit} deles, e a URL fica com ` +
        `${u.length} B — acima do muro de ${MURO_OF_GATEWAY} B`,
    ).toBeLessThan(MURO_OF_GATEWAY);
  });

  it("the search continues to work when there are FEW contacts — the 'don't do X' pair", async () => {
    const u = decodeURIComponent(await urlOfSearch(3));
    expect(u, "os ids sumiram da URL — a busca por contato deixou de acontecer").toMatch(
      /contact_id\.in\.\(.*00000000-1111/,
    );
    expect(u, "a busca por conteúdo saiu junto").toContain("last_message_preview.ilike");
  });
});
