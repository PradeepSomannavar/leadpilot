import { describe, expect, it } from "vitest";

import { readLeadSpreadsheet } from "@/lib/leads/spreadsheet";

function ok(content: string) {
  const r = readLeadSpreadsheet(content);
  if ("erro" in r) throw new Error(`esperava leitura, veio erro: ${r.erro}`);
  return r;
}

describe("reading the lead sheet", () => {
  it("empty worksheet is rejected with reason, does not return empty list", () => {

    expect(readLeadSpreadsheet("")).toEqual({ erro: expect.stringContaining("empty") });
  });

  it("without a column that NAME the business, refuses BEFORE processing the lines", () => {
    const r = readLeadSpreadsheet("valor,origem\n100,site\n200,indicacao");
    expect(r).toHaveProperty("erro");


    expect((r as { erro: string }).erro).toContain("valor");
  });

  it("accept the ; of Excel in Portuguese and the header with an accent", () => {
    const r = ok("Nome;Telefone;Observação\nAna Souza;11988887777;retorno em junho");
    expect(r.leads).toHaveLength(1);
    expect(r.leads[0]!.title).toBe("Ana Souza");
    expect(r.leads[0]!.description).toBe("retorno em junho");
  });

  it("value in Brazilian currency becomes cents; the illegible becomes a rejected line", () => {
    const r = ok('nome,valor\nAna,"R$ 1.200,00"\nBruno,doze mil\nCarla,1200');
    expect(r.leads.map((l) => [l.title, l.value_cents])).toEqual([
      ["Ana", 120000],
      ["Carla", 120000],
    ]);
    expect(r.erros).toHaveLength(1);
    expect(r.erros[0]!.linha).toBe(3);

    expect(r.erros[0]!.motivo).toContain("doze mil");
  });

  it("without title column, the CONTACT name names the card", () => {

    const r = ok("nome do contato,telefone\nAna Souza,11988887777");
    expect(r.leads[0]!.title).toBe("Ana Souza");
    expect(r.leads[0]!.nome_do_contato).toBe("Ana Souza");
  });

  it("line without any name is rejected, it does not become a generic card", () => {
    const r = ok("nome,valor\n,100\nBruno,200");
    expect(r.leads.map((l) => l.title)).toEqual(["Bruno"]);
    expect(r.erros[0]!.motivo).toContain("no deal name and no contact name");
  });

  it("telephone with mask becomes E.164; Illegibility DOES NOT bring down the deal", () => {
    const r = ok("nome,telefone\nAna,(11) 98888-7777\nBruno,não tem");
    expect(r.leads).toHaveLength(2);
    expect(r.leads[0]!.telefone).toBe("+5511988887777");


    expect(r.leads[1]!.telefone).toBeNull();
    expect(r.erros.some((e) => e.motivo.includes("não tem"))).toBe(true);
  });

  it("unknown columns are NAMED, not silently discarded", () => {


    const r = ok("nome,cpf do cliente,rating\nAna,111,5");
    expect(r.colunasIgnoradas).toEqual(["cpf do cliente", "rating"]);
  });

  it("blank line in the middle does not become a lead or error", () => {
    const r = ok("nome\nAna\n\nBruno");
    expect(r.leads.map((l) => l.title)).toEqual(["Ana", "Bruno"]);
    expect(r.erros).toEqual([]);
  });

  it("tags separated by a comma, semicolon or slash become a list", () => {
    const r = ok('nome,tags\nAna,"quente;retorno"');
    expect(r.leads[0]!.tags).toEqual(["quente", "retorno"]);
  });

  it("the reported row is the one that the person SEE in the spreadsheet (1 is the header)", () => {
    const r = ok("nome,valor\nAna,100\nBruno,xis");
    expect(r.erros[0]!.linha).toBe(3);
  });
});
