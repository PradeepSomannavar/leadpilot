import { describe, expect, it } from "vitest";

import { AVISO_ESCRITA, AVISO_LEITURA_AMPLA, AVISO_ROLE, AVISO_SEM_CONFERIR, interpretarGrants } from "./grants";

const DB = "wp";

describe("interpretarGrants", () => {
  it("read-only view users receive no warning", () => {
    const rows = ["GRANT USAGE ON *.* TO `leitor`@`%`", "GRANT SELECT ON `wp`.`v_imoveis` TO `leitor`@`%`"];
    expect(interpretarGrants(rows, DB)).toBeNull();
  });

  it("column-level SELECT receives no warning; not database-wide access", () => {
    expect(interpretarGrants(["GRANT SELECT (`id`, `nome`) ON `wp`.`clientes` TO `u`@`%`"], DB)).toBeNull();
  });

  it("INSERT/UPDATE/DELETE and privileges beyond SELECT/USAGE warn about writing", () => {
    for (const privilege of ["INSERT", "UPDATE", "DELETE", "CREATE", "DROP", "ALTER", "INDEX", "FILE", "SUPER", "PROCESS", "EXECUTE", "TRIGGER", "EVENT", "LOCK TABLES", "CREATE ROUTINE", "ALTER ROUTINE"]) {
      const notice = interpretarGrants([`GRANT SELECT, ${privilege} ON \`wp\`.\`v\` TO \`u\`@\`%\``], DB);
      expect(notice, privilege).toContain(AVISO_ESCRITA);
    }
  });

  it("database ALL PRIVILEGES warns about writing AND broad reading", () => {
    const noticeLocal = interpretarGrants(["GRANT ALL PRIVILEGES ON `wp`.* TO `u`@`%`"], DB)!;
    expect(noticeLocal).toContain(AVISO_ESCRITA);
    expect(noticeLocal).toContain(AVISO_LEITURA_AMPLA);
  });

  it("WITH GRANT OPTION counts as writing", () => {
    expect(interpretarGrants(["GRANT SELECT ON `wp`.`v` TO `u`@`%` WITH GRANT OPTION"], DB)).toContain(AVISO_ESCRITA);
  });

  it("SELECT on *.* or entire database warns only about broad reads", () => {
    expect(interpretarGrants(["GRANT SELECT ON *.* TO `u`@`%`"], DB)).toBe(AVISO_LEITURA_AMPLA);
    expect(interpretarGrants(["GRANT SELECT ON `wp`.* TO `u`@`%`"], DB)).toBe(AVISO_LEITURA_AMPLA);
  });

  it("SELECT on ANOTHER database is not broad access to this database", () => {
    expect(interpretarGrants(["GRANT SELECT ON `outro`.* TO `u`@`%`"], DB)).toBeNull();
  });

  it("escaped underscores in GRANT database names still match", () => {
    expect(interpretarGrants(["GRANT SELECT ON `meu\\_banco`.* TO `u`@`%`"], "meu_banco")).toBe(AVISO_LEITURA_AMPLA);
  });

  it("role grants cannot verify inherited roles", () => {
    expect(interpretarGrants(["GRANT `leitor_role`@`%` TO `u`@`%`"], DB)).toBe(AVISO_ROLE);
  });

  it("unrecognized grant lines cannot be verified", () => {
    expect(interpretarGrants(["algo que não é um GRANT"], DB)).toBe(AVISO_SEM_CONFERIR);
  });

  it("combines warnings, writing first, capped at 500 characters", () => {
    const noticeLocal2 = interpretarGrants(["GRANT ALL PRIVILEGES ON *.* TO `root`@`%`"], DB)!;
    expect(noticeLocal2.indexOf(AVISO_ESCRITA)).toBeLessThan(noticeLocal2.indexOf(AVISO_LEITURA_AMPLA));
    expect(noticeLocal2.length).toBeLessThanOrEqual(500);
  });

  it("empty grants list cannot be verified", () => {
    expect(interpretarGrants([], DB)).toBe(AVISO_SEM_CONFERIR);
  });
});
