import { describe, expect, it } from "vitest";

import { listContactsHandler } from "@/app/api/v1/contacts/_handler";
import { termWithoutAccents } from "@/lib/inbox/termo-de-busca";

const ORG = "11111111-1111-4111-8111-111111111111";


const PAULO_LIMA_JR = "Paulo Lima Jr";

function supabaseEspiao() {
  const state = {
    aberturas: 0,
    execucoes: 0,
    filtros: [] as string[],
    igualdades: [] as Array<[string, unknown]>,
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const chain: any = {
    select: () => chain,
    eq: (column: string, value: unknown) => {
      state.igualdades.push([column, value]);
      return chain;
    },
    order: () => chain,
    limit: () => chain,
    contains: () => chain,
    is: () => chain,
    in: () => chain,
    or: (expr: string) => {
      state.filtros.push(expr);
      return chain;
    },
    then: (res: (v: unknown) => unknown) => {
      state.execucoes += 1;
      return Promise.resolve({ data: [], error: null }).then(res);
    },
  };
  return {
    client: {
      from: () => {
        state.aberturas += 1;
        return chain;
      },
    } as never,
    estado: state,
  };
}

async function search(term: string, onlyContact?: string) {
  const { client, estado: state } = supabaseEspiao();
  const result = await listContactsHandler(
    client,
    { organization_id: ORG, actor: { type: "user", id: "u-1" }, requestId: "req" },
    { search: term, limit: 20 },
    onlyContact,
  );
  return {
    resultado: result,
    aberturas: state.aberturas,
    execucoes: state.execucoes,
    filtro: state.filtros[state.filtros.length - 1] ?? "",
    igualdades: state.igualdades,
  };
}

function escapeRegex(ch: string): string {
  return ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function padraoHome(padrao: string, value: string): boolean {
  let re = "";
  for (let i = 0; i < padrao.length; i++) {
    const ch = padrao[i]!;
    if (ch === "\\" && i + 1 < padrao.length) {
      re += escapeRegex(padrao[++i]!);
    } else if (ch === "*" || ch === "%") {
      re += ".*";
    } else if (ch === "_") {
      re += ".";
    } else {
      re += escapeRegex(ch);
    }
  }
  return new RegExp(`^${re}$`, "i").test(value);
}

type Operador = "like" | "ilike";


function conditions(filter: string): Array<{ coluna: string; operador: Operador; padrao: string }> {
  return [...filter.matchAll(/(\w+)\.(like|ilike)\.([^,]+)/g)].map((m) => ({
    coluna: m[1]!,
    operador: m[2] as Operador,
    padrao: m[3]!,
  }));
}

function home(condition: { coluna: string; padrao: string }, value: string): boolean {
  const ofDatabase = condition.coluna.startsWith("busca_sem_acento") ? termWithoutAccents(value) : value;
  return padraoHome(condition.padrao, ofDatabase);
}


function foundInName(filter: string, name: string): boolean {
  return conditions(filter)
    .filter((c) => c.coluna.startsWith("busca_sem_acento"))
    .some((c) => home(c, name));
}

describe("contact search: term is normalized by repo ruler (#1835, F1)", () => {
  it('double space ("Paulo Lima") starts to find "Paulo Lima Jr"', async () => {
    const { filtro: filter } = await search("Paulo  Lima");
    expect(foundInName(filter, PAULO_LIMA_JR), `filtro=${filter}`).toBe(true);
    expect(filter).not.toContain("Paulo  Lima");
    expect(filter).toContain("busca_sem_acento.like.");
  });

  it('non-adjacent words ("Paulo Jr") become "Paulo Lima Jr"', async () => {
    const { filtro: filter } = await search("Paulo Jr");
    expect(foundInName(filter, PAULO_LIMA_JR), `filtro=${filter}`).toBe(true);

    expect(filter).not.toContain("Paulo Jr");
  });

  it('comma ("Silva, Maria") no longer requires adjacency — nor injection into or=', async () => {
    const withComma = await search("Silva, Maria");
    expect(withComma.filtro).not.toContain("Silva,");
    expect(foundInName(withComma.filtro, "Silva, Maria"), `filtro=${withComma.filtro}`).toBe(
      true,
    );

    const withoutComma = await search("Silva Maria");
    expect(foundInName(withoutComma.filtro, "Silva, Maria"), `filtro=${withoutComma.filtro}`).toBe(
      true,
    );
  });

  it('1-character term ("a") NOT query — returning the entire list is noise', async () => {
    const { aberturas: openings, execucoes: executions, filtro: filter, resultado: result } = await search("a");
    expect(openings).toBe(0);
    expect(executions).toBe(0);
    expect(filter).toBe("");
    expect(result).toEqual({ contacts: [], cursor: null, has_more: false });
  });

  it("just scores don't consult either — the floor measures AFTER normalizing", async () => {
    const { aberturas: openings, execucoes: executions } = await search(", ,");
    expect(openings).toBe(0);
    expect(executions).toBe(0);
  });

  it.each(["()", "((", "(a", "a)", "( a )"])(
    'parenthesis does not pierce the floor: "%s" DOES NOT query',
    async (term) => {
      const { aberturas: openings, execucoes: executions } = await search(term);
      expect(openings).toBe(0);
      expect(executions).toBe(0);
    },
  );

  it.each([
    "a,organization_id.neq.x",
    "a),or(id.not.is.null",
    "a,organization_id.eq.00000000-0000-0000-0000-000000000000,id.not.is.null",
    '"a"',
    "a.b:c",
    "a&or=(id.not.is.null)",
  ])(
    'malicious term "%s" does not open new condition in or= nor removes the org filter',
    async (term) => {
      const { execucoes: executions, filtro: filter, igualdades } = await search(term);
      expect(executions).toBe(1);


      expect(filter).not.toMatch(/[()]/);
      const columns = filter.split(",").map((cond) => cond.split(".")[0]);
      expect(columns).toEqual(["busca_sem_acento", "email", "phone_number"]);


      expect(igualdades).toContainEqual(["organization_id", ORG]);
    },
  );

  it("CONTROL: real term continues querying and filtering", async () => {
    const { aberturas: openings, execucoes: executions, filtro: filter } = await search("Paulo");
    expect(openings).toBe(1);
    expect(executions).toBe(1);
    expect(filter).not.toBe("");
    expect(foundInName(filter, PAULO_LIMA_JR)).toBe(true);
    expect(foundInName(filter, "Maria Silva")).toBe(false);
  });

  it("CONTROL: the `%` entered remains literal, does not become a wildcard", async () => {


    const { filtro: filter } = await search("100%");
    expect(foundInName(filter, "Plano 100%"), `filtro=${filter}`).toBe(true);
    expect(foundInName(filter, "Plano 1000"), `filtro=${filter}`).toBe(false);
    expect(foundInName(filter, "Maria Silva"), `filtro=${filter}`).toBe(false);
  });

  it("CONTROL: `_` typed is also literal", async () => {
    const { filtro: filter } = await search("a_b");
    expect(foundInName(filter, "a_b"), `filtro=${filter}`).toBe(true);
    expect(foundInName(filter, "axb"), `filtro=${filter}`).toBe(false);
  });
});

describe("contact search: the accent houses on both sides (#3918)", () => {
  it('"Andreia" thinks "Andréia" — the literal defect of the story', async () => {
    const { filtro: filter } = await search("Andreia");
    expect(foundInName(filter, "Andréia Souza"), `filtro=${filter}`).toBe(true);
  });

  it('"Andréia" thinks "Andreia" — the opposite way', async () => {
    const { filtro: filter } = await search("Andréia");
    expect(foundInName(filter, "Andreia Souza"), `filtro=${filter}`).toBe(true);
    expect(foundInName(filter, "Andréia Souza"), `filtro=${filter}`).toBe(true);
  });

  it.each([
    ["Leticia", "Letícia Lima"],
    ["Letícia", "Leticia Lima"],
    ["Joao", "João Pereira"],
    ["João", "Joao Pereira"],
    ["Conceicao", "Conceição Alves"],
    ["Conceição", "Conceicao Alves"],
    ["Julia", "Júlia Ramos"],
  ])('"%s" acha "%s"', async (term, name) => {
    const { filtro: filter } = await search(term);
    expect(foundInName(filter, name), `filtro=${filter}`).toBe(true);
  });

  it('"MARCIA" finds "Márcia" — box and accent together', async () => {
    const { filtro: filter } = await search("MARCIA");
    expect(foundInName(filter, "Márcia Conceição"), `filtro=${filter}`).toBe(true);
  });

  it("does not become 'finds everything': term without relationship continues without marriage", async () => {
    const { filtro: filter } = await search("Andreia");
    expect(foundInName(filter, "Josefina"), `filtro=${filter}`).toBe(false);
    expect(foundInName(filter, "Marcia"), `filtro=${filter}`).toBe(false);
  });

  it("cedilla, hyphen and apostrophe cross the entire ruler", async () => {
    const { filtro: conceicao } = await search("Conceição");
    expect(foundInName(conceicao, "Conceicao")).toBe(true);

    const { filtro: hyphen } = await search("Ana-Maria");
    expect(foundInName(hyphen, "Ana-Maria Silva"), `filtro=${hyphen}`).toBe(true);

    const { filtro: apostrofo } = await search("D'Avila");
    expect(foundInName(apostrofo, "D'Avila Costa"), `filtro=${apostrofo}`).toBe(true);
  });

  it("accent outside of Portuguese also matches — the column is NFD, not a spelling table", async () => {


    const { filtro: penalty } = await search("Pena");
    expect(foundInName(penalty, "Peña & Müller"), `filtro=${penalty}`).toBe(true);
    const { filtro: muller } = await search("Muller");
    expect(foundInName(muller, "Peña & Müller"), `filtro=${muller}`).toBe(true);
  });

  it("emoji keeps finding — tag removal doesn't eat the emoji", async () => {
    const { filtro: filter } = await search("Maria 👍");
    expect(foundInName(filter, "Maria 👍 Santos"), `filtro=${filter}`).toBe(true);
  });
});

describe("contact search: the other doors are still standing", () => {
  it("telephone and email remain in OR, with number variants", async () => {
    const { filtro: filter } = await search("3284793302");
    expect(filter).toContain("phone_number.ilike.*3284793302*");
    expect(filter).toContain("phone_number.ilike.%5532984793302%");
    expect(filter).toContain("email.ilike.*3284793302*");
  });

  it("the agent search during the conversation DOES NOT look at the name of the agenda (#2439)", async () => {
    const filter = (await search("caloteira", "22222222-2222-4222-8222-222222222222")).filtro;
    expect(filter).not.toContain("address_book_name");
    expect(filter).toContain("busca_sem_acento_sem_agenda.like.");
    expect(filter).not.toContain("busca_sem_acento.like.");

    expect(filter).toContain("email.ilike.");
  });

  it("no typed character reaches or= like , ( or ) — via the handler path", async () => {
    const sample = [
      ...Array.from({ length: 0x7f - 0x20 }, (_, i) => String.fromCharCode(0x20 + i)),
      " ",
      " ",
      "（",
      "）",
      "，",
      "،",
      "、",
      "ñ",
      "Å",
      "👍",
    ];
    for (const ch of sample) {
      const { filtro: filter, execucoes: executions } = await search(`ab${ch}cd`);
      expect(executions, JSON.stringify(ch)).toBe(1);
      expect(filter, JSON.stringify(ch)).not.toMatch(/[()]/);
      const columns = filter.split(",").map((cond) => cond.split(".")[0]);
      expect(columns, JSON.stringify(ch)).toEqual(["busca_sem_acento", "email", "phone_number"]);
    }
  });
});
