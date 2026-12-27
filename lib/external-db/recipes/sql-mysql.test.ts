import { describe, expect, it } from "vitest";

import { quoteMysqlIdentifier, escaparLikeMysql } from "./sql-mysql";

describe("quotarIdentificadorMysql", () => {
  it("coloca o nome entre crases", () => {
    expect(quoteMysqlIdentifier("wp_posts")).toBe("`wp_posts`");
  });

  it("dobra a crase interna (identificador com crase vira `` a``b ``)", () => {
    expect(quoteMysqlIdentifier("a`b")).toBe("`a``b`");
  });

  it("não muda nomes comuns de tabela", () => {
    expect(quoteMysqlIdentifier("wp_postmeta")).toBe("`wp_postmeta`");
    expect(quoteMysqlIdentifier("mp")).toBe("`mp`");
  });
});

describe("escaparLikeMysql", () => {
  it("escape de !, % e _ com o prefixo !", () => {
    expect(escaparLikeMysql("a!b%c_d")).toBe("a!!b!%c!_d");
  });

  it("não altera textos sem curingas", () => {
    expect(escaparLikeMysql("camisa")).toBe("camisa");
    expect(escaparLikeMysql("")).toBe("");
  });
});
