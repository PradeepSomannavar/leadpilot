import { describe, expect, it } from "vitest";

import { validarConsultaDeReceita } from "./validador";

const TABLES = ["wp_posts", "wp_postmeta"];

describe("validarConsultaDeReceita — second guard", () => {
  it("accepts legitimate SELECT with placeholders", () => {
    const sql =
      "select `wp_posts`.`ID` as id from `wp_posts` where `wp_posts`.`post_type` = ? and `wp_posts`.`post_status` = ? limit ?";
    expect(() => validarConsultaDeReceita(sql, TABLES)).not.toThrow();
  });

  it("rejects multiple semicolon-separated commands", () => {
    expect(() =>
      validarConsultaDeReceita("select 1 from wp_posts; drop table wp_posts", TABLES),
    ).toThrow(/consulta_nao_pode_ter_mais_de_um_comando/);
  });

  it("rejects non-SELECT beginnings", () => {
    expect(() => validarConsultaDeReceita("insert into wp_posts (id) values (1)", TABLES)).toThrow(
      /consulta_deve_comecar_com_select/,
    );
  });

  it("rejects -- line comments", () => {
    expect(() =>
      validarConsultaDeReceita("select 1 from wp_posts -- dropar tudo", TABLES),
    ).toThrow(/comentario_proibido/);
  });

  it("rejects /* block comments", () => {
    expect(() =>
      validarConsultaDeReceita("select 1 from wp_posts /* dropar */", TABLES),
    ).toThrow(/comentario_proibido/);
  });

  it("rejects # MySQL comments", () => {
    expect(() => validarConsultaDeReceita("select 1 from wp_posts # dropar", TABLES)).toThrow(
      /comentario_proibido/,
    );
  });

  it("rejects INTO", () => {
    expect(() =>
      validarConsultaDeReceita("select id into @x from wp_posts", TABLES),
    ).toThrow(/palavra_proibida/);
  });

  it("rejects FOR UPDATE", () => {
    expect(() =>
      validarConsultaDeReceita("select * from wp_posts for update", TABLES),
    ).toThrow(/palavra_proibida/);
  });

  it("rejects LOCK", () => {
    expect(() => validarConsultaDeReceita("select * from wp_posts lock in share mode", TABLES)).toThrow(
      /palavra_proibida/,
    );
  });

  it("forbidden words inside backtick identifiers do NOT block", () => {
    const sql =
      "select `wp_posts`.`bloco_clock` as c, `wp_posts`.`quinto` as q, `wp_posts`.`into` as i from `wp_posts` where `wp_posts`.`lock` = ?";
    expect(() => validarConsultaDeReceita(sql, TABLES)).not.toThrow();
  });

  it("unquoted forbidden words remain blocked beside quoted identifiers", () => {
    expect(() =>
      validarConsultaDeReceita("select `bloco_clock` from wp_posts into outfile '/tmp/x'", TABLES),
    ).toThrow(/palavra_proibida:INTO/);
    expect(() => validarConsultaDeReceita("select `a` from wp_posts into`b`", TABLES)).toThrow(
      /palavra_proibida:INTO/,
    );
    expect(() => validarConsultaDeReceita("select 1 from wp_posts into outfile '/tmp/x'", TABLES)).toThrow(
      /palavra_proibida/,
    );
    expect(() => validarConsultaDeReceita("lock tables wp_posts read", TABLES)).toThrow(
      /consulta_deve_comecar_com_select/,
    );
    expect(() =>
      validarConsultaDeReceita("select `ID` from `wp_posts` lock in share mode", TABLES),
    ).toThrow(/palavra_proibida:LOCK/);
  });

  it("rejects SLEEP(", () => {
    expect(() => validarConsultaDeReceita("select sleep(5) from wp_posts", TABLES)).toThrow(
      /palavra_proibida/,
    );
  });

  it("rejects BENCHMARK(", () => {
    expect(() => validarConsultaDeReceita("select benchmark(1000000,1) from wp_posts", TABLES)).toThrow(
      /palavra_proibida/,
    );
  });

  it("rejects LOAD_FILE", () => {
    expect(() => validarConsultaDeReceita("select load_file('/etc/passwd')", TABLES)).toThrow(
      /palavra_proibida/,
    );
  });

  it("rejects OUTFILE", () => {
    expect(() => validarConsultaDeReceita("select * from wp_posts into outfile '/tmp/x'", TABLES)).toThrow(
      /palavra_proibida/,
    );
  });

  it("rejects unallowed FROM tables", () => {
    expect(() =>
      validarConsultaDeReceita("select * from wp_users where id = 1", TABLES),
    ).toThrow(/tabela_nao_liberada:wp_users/);
  });

  it("rejects unallowed JOIN tables", () => {
    expect(() =>
      validarConsultaDeReceita(
        "select * from wp_posts join wp_users on wp_users.id = wp_posts.id",
        TABLES,
      ),
    ).toThrow(/tabela_nao_liberada:wp_users/);
  });

  it("detects concatenated parameters interpreted as tables", () => {


    expect(() =>
      validarConsultaDeReceita("select * from wp_posts_123 where id = ?", TABLES),
    ).toThrow(/tabela_nao_liberada:wp_posts_123/);
  });

  it("checks SELECT subquery tables, including group_concat", () => {
    const sql =
      "select p.ID, (select group_concat(t.name) from `wp_term_relationships` tr join `wp_term_taxonomy` tt on tt.term_taxonomy_id = tr.term_taxonomy_id join `wp_terms` t on t.term_id = tt.term_id where tr.object_id = p.ID) as bairro from `wp_posts` p limit 5";
    expect(() => validarConsultaDeReceita(sql, [...TABLES, "wp_terms", "wp_term_taxonomy", "wp_term_relationships"])).not.toThrow();
    expect(() =>
      validarConsultaDeReceita(sql, TABLES),
    ).toThrow(/tabela_nao_liberada:wp_term_relationships/);
  });

  it("checks WHERE EXISTS tables against allowlist", () => {
    const sql =
      "select * from `wp_posts` p where exists (select 1 from `wp_term_relationships` tr where tr.object_id = p.ID) limit 5";
    expect(() =>
      validarConsultaDeReceita(sql, [...TABLES, "wp_term_relationships"]),
    ).not.toThrow();
    expect(() => validarConsultaDeReceita(sql, TABLES)).toThrow(
      /tabela_nao_liberada:wp_term_relationships/,
    );
  });
});
