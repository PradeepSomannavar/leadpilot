import { describe, expect, it } from "vitest";

import { listContactsHandler } from "@/app/api/v1/contacts/_handler";
import { termoSemAcento } from "@/lib/inbox/termo-de-busca";

const ORG = "11111111-1111-4111-8111-111111111111";

/** Client mínimo que só guarda o filtro `.or()` que o handler montou. */
function supabaseEspiao() {
  const filtros: string[] = [];
  const colunasIs: string[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const chain: any = {
    select: () => chain,
    eq: () => chain,
    order: () => chain,
    limit: () => chain,
    contains: () => chain,
    is: (col: string) => {
      colunasIs.push(col);
      return chain;
    },
    or: (expr: string) => {
      filtros.push(expr);
      return chain;
    },
    then: (res: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(res),
  };
  return { client: { from: () => chain } as never, filtros, colunasIs };
}

async function filtroDaBusca(termo: string, soContato?: string): Promise<string> {
  const { client, filtros } = supabaseEspiao();
  await listContactsHandler(
    client,
    { organization_id: ORG, actor: { type: "user", id: "u-1" }, requestId: "req" },
    { search: termo, limit: 20 },
    soContato,
  );
  return filtros[0] ?? "";
}

function casaNoNome(filtro: string, nome: string): boolean {
  const normalizado = termoSemAcento(nome);
  return [...filtro.matchAll(/(busca_sem_acento(?:_sem_agenda)?)\.like\.([^,]+)/g)].some((m) =>
    padraoCasa(m[2]!, normalizado),
  );
}

/** O `LIKE` do PostgREST: `*` é curinga, `\%`/`\_` são literais. */
function padraoCasa(padrao: string, valor: string): boolean {
  const literal = (ch: string) => ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  let re = "";
  for (let i = 0; i < padrao.length; i++) {
    const ch = padrao[i]!;
    if (ch === "\\" && i + 1 < padrao.length) re += literal(padrao[++i]!);
    else if (ch === "*" || ch === "%") re += ".*";
    else if (ch === "_") re += ".";
    else re += literal(ch);
  }
  return new RegExp(`^${re}$`).test(valor);
}

/** As colunas que a listagem exige serem NULL. */
async function colunasComIsNull(): Promise<string[]> {
  const { client, colunasIs } = supabaseEspiao();
  await listContactsHandler(
    client,
    { organization_id: ORG, actor: { type: "user", id: "u-1" }, requestId: "req" },
    { limit: 20 },
  );
  return colunasIs;
}

describe("busca de contatos", () => {
  it("procura no display_name — o nome que a tela mostra e o WhatsApp preenche", async () => {
    const filtro = await filtroDaBusca("Cliente Retorno");
    expect(filtro).toContain("busca_sem_acento.like.");
    expect(casaNoNome(filtro, "Cliente Retorno E2E"), `filtro=${filtro}`).toBe(true);
  });

  it("procura no nome da agenda do celular — a tela o mostra quando não há nome no CRM (#2439)", async () => {
    // A coluna do banco carrega `display_name`, `name` E `address_book_name`;
    // por isso o nome da agenda continua alcançável sem uma condição própria.
    const filtro = await filtroDaBusca("João obra");
    expect(filtro).toContain("busca_sem_acento.like.");
    expect(casaNoNome(filtro, "João obra"), `filtro=${filtro}`).toBe(true);
  });

  it("a busca do agente durante a conversa NÃO olha o nome da agenda — ele é só da equipe (#2439)", async () => {
    const filtro = await filtroDaBusca("caloteira", "22222222-2222-4222-8222-222222222222");
    expect(filtro).not.toContain("address_book_name");
    expect(filtro).toContain("busca_sem_acento_sem_agenda.like.");
    expect(filtro).not.toContain("busca_sem_acento.like.");
  });

  it("continua procurando nas colunas que já procurava", async () => {
    // A adição não pode custar as outras: quem cadastrou o contato à mão tem
    // `name`, e quem digita telefone espera achar por telefone.
    const filtro = await filtroDaBusca("Maria");
    for (const coluna of ["busca_sem_acento.like", "email.ilike", "phone_number.ilike"]) {
      expect(filtro).toContain(coluna);
    }
  });

  it("nome com vírgula não injeta condição extra no filtro", async () => {
    const filtro = await filtroDaBusca("Silva, Maria");
    expect(filtro).not.toContain("Silva,");
    // Os dois sentidos: quem DIGITA a vírgula acha o cadastro que a tem, e quem
    // não digita também — é o curinga que a normalização põe no lugar dela.
    expect(casaNoNome(filtro, "Silva, Maria"), `filtro=${filtro}`).toBe(true);
    expect(casaNoNome(await filtroDaBusca("Silva Maria"), "Silva, Maria")).toBe(true);
  });

  it("curinga do LIKE digitado pelo usuário é literal, não coringa", async () => {
    // No `like` o `%` e o `_` SÃO curinga de natureza — quem os torna literais
    // é o escape do `termoSeguroParaOr`. Prova nos dois sentidos.
    const filtro = await filtroDaBusca("100%");
    expect(casaNoNome(filtro, "Plano 100%"), `filtro=${filtro}`).toBe(true);
    expect(casaNoNome(filtro, "Plano 1000"), `filtro=${filtro}`).toBe(false);
  });

  it("busca o celular também pela grafia com o nono — senão o cadastro some", async () => {
    // Quem cola +553284793302 tem que achar o contato gravado como +5532984793302.
    const filtro = await filtroDaBusca("3284793302");
    expect(filtro).toContain("phone_number.ilike.%5532984793302%");
  });

  it("a lápide de uma fusão não é um contato da lista", async () => {
    expect(await colunasComIsNull()).toContain("is_merged_into");
  });
});
