import { describe, expect, it } from "vitest";

import { listContactsHandler } from "@/app/api/v1/contacts/_handler";
import { termWithoutAccents } from "@/lib/inbox/termo-de-busca";

const ORG = "11111111-1111-4111-8111-111111111111";


function supabaseSpy() {
  const filters: string[] = [];
  const columnsIs: string[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const chain: any = {
    select: () => chain,
    eq: () => chain,
    order: () => chain,
    limit: () => chain,
    contains: () => chain,
    is: (col: string) => {
      columnsIs.push(col);
      return chain;
    },
    or: (expr: string) => {
      filters.push(expr);
      return chain;
    },
    then: (response: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(response),
  };
  return { client: { from: () => chain } as never, filtros: filters, colunasIs: columnsIs };
}

async function filterOfSearch(term: string, onlyContact?: string): Promise<string> {
  const { client, filtros: filters } = supabaseSpy();
  await listContactsHandler(
    client,
    { organization_id: ORG, actor: { type: "user", id: "u-1" }, requestId: "req" },
    { search: term, limit: 20 },
    onlyContact,
  );
  return filters[0] ?? "";
}

function homeInName(filter: string, name: string): boolean {
  const normalizado = termWithoutAccents(name);
  return [...filter.matchAll(/(busca_sem_acento(?:_sem_agenda)?)\.like\.([^,]+)/g)].some((m) =>
    patternHome(m[2]!, normalizado),
  );
}


function patternHome(pattern: string, value: string): boolean {
  const literal = (ch: string) => ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  let re = "";
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i]!;
    if (ch === "\\" && i + 1 < pattern.length) re += literal(pattern[++i]!);
    else if (ch === "*" || ch === "%") re += ".*";
    else if (ch === "_") re += ".";
    else re += literal(ch);
  }
  return new RegExp(`^${re}$`).test(value);
}


async function columnsWithIsNull(): Promise<string[]> {
  const { client, colunasIs: columnsIs } = supabaseSpy();
  await listContactsHandler(
    client,
    { organization_id: ORG, actor: { type: "user", id: "u-1" }, requestId: "req" },
    { limit: 20 },
  );
  return columnsIs;
}

describe("contact search", () => {
  it("searches display_name — the name that the screen shows and WhatsApp fills in", async () => {
    const filter = await filterOfSearch("Cliente Retorno");
    expect(filter).toContain("busca_sem_acento.like.");
    expect(homeInName(filter, "Cliente Retorno E2E"), `filtro=${filter}`).toBe(true);
  });

  it("searches the name in the phone's address book — the screen shows it when there is no name in the CRM (#2439)", async () => {


    const filter = await filterOfSearch("João obra");
    expect(filter).toContain("busca_sem_acento.like.");
    expect(homeInName(filter, "João obra"), `filtro=${filter}`).toBe(true);
  });

  it("the agent search during the conversation DOES NOT look at the name on the agenda — it is only for the team (#2439)", async () => {
    const filter = await filterOfSearch("caloteira", "22222222-2222-4222-8222-222222222222");
    expect(filter).not.toContain("address_book_name");
    expect(filter).toContain("busca_sem_acento_sem_agenda.like.");
    expect(filter).not.toContain("busca_sem_acento.like.");
  });

  it("Keep looking in the columns you were already looking for", async () => {


    const filter = await filterOfSearch("Maria");
    for (const column of ["busca_sem_acento.like", "email.ilike", "phone_number.ilike"]) {
      expect(filter).toContain(column);
    }
  });

  it("name with comma does not inject extra condition into the filter", async () => {
    const filter = await filterOfSearch("Silva, Maria");
    expect(filter).not.toContain("Silva,");


    expect(homeInName(filter, "Silva, Maria"), `filtro=${filter}`).toBe(true);
    expect(homeInName(await filterOfSearch("Silva Maria"), "Silva, Maria")).toBe(true);
  });

  it("LIKE wildcard entered by user is literal, not wildcard", async () => {


    const filter = await filterOfSearch("100%");
    expect(homeInName(filter, "Plano 100%"), `filtro=${filter}`).toBe(true);
    expect(homeInName(filter, "Plano 1000"), `filtro=${filter}`).toBe(false);
  });

  it("Also search the cell phone using the spelling with the ninth number — otherwise the registration disappears", async () => {

    const filter = await filterOfSearch("3284793302");
    expect(filter).toContain("phone_number.ilike.%5532984793302%");
  });

  it("a merger's tombstone is not a list contact", async () => {
    expect(await columnsWithIsNull()).toContain("is_merged_into");
  });
});
