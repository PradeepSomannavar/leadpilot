import { describe, expect, it } from "vitest";

import { WRITE_NOTICE, BROAD_READ_NOTICE, ROLE_NOTICE, UNCHECKED_NOTICE, interpretGrants } from "./grants";

const DB = "wp";

describe("interpretarGrants", () => {
  it("read-only view users receive no warning", () => {
    const rows = ["GRANT USAGE ON *.* TO `leitor`@`%`", "GRANT SELECT ON `wp`.`v_imoveis` TO `leitor`@`%`"];
    expect(interpretGrants(rows, DB)).toBeNull();
  });

  it("column-level SELECT receives no warning; not database-wide access", () => {
    expect(interpretGrants(["GRANT SELECT (`id`, `nome`) ON `wp`.`clientes` TO `u`@`%`"], DB)).toBeNull();
  });

  it("INSERT/UPDATE/DELETE and privileges beyond SELECT/USAGE warn about writing", () => {
    for (const privilege of ["INSERT", "UPDATE", "DELETE", "CREATE", "DROP", "ALTER", "INDEX", "FILE", "SUPER", "PROCESS", "EXECUTE", "TRIGGER", "EVENT", "LOCK TABLES", "CREATE ROUTINE", "ALTER ROUTINE"]) {
      const notice = interpretGrants([`GRANT SELECT, ${privilege} ON \`wp\`.\`v\` TO \`u\`@\`%\``], DB);
      expect(notice, privilege).toContain(WRITE_NOTICE);
    }
  });

  it("database ALL PRIVILEGES warns about writing AND broad reading", () => {
    const noticeLocal = interpretGrants(["GRANT ALL PRIVILEGES ON `wp`.* TO `u`@`%`"], DB)!;
    expect(noticeLocal).toContain(WRITE_NOTICE);
    expect(noticeLocal).toContain(BROAD_READ_NOTICE);
  });

  it("WITH GRANT OPTION counts as writing", () => {
    expect(interpretGrants(["GRANT SELECT ON `wp`.`v` TO `u`@`%` WITH GRANT OPTION"], DB)).toContain(WRITE_NOTICE);
  });

  it("SELECT on *.* or entire database warns only about broad reads", () => {
    expect(interpretGrants(["GRANT SELECT ON *.* TO `u`@`%`"], DB)).toBe(BROAD_READ_NOTICE);
    expect(interpretGrants(["GRANT SELECT ON `wp`.* TO `u`@`%`"], DB)).toBe(BROAD_READ_NOTICE);
  });

  it("SELECT on ANOTHER database is not broad access to this database", () => {
    expect(interpretGrants(["GRANT SELECT ON `outro`.* TO `u`@`%`"], DB)).toBeNull();
  });

  it("escaped underscores in GRANT database names still match", () => {
    expect(interpretGrants(["GRANT SELECT ON `meu\\_banco`.* TO `u`@`%`"], "meu_banco")).toBe(BROAD_READ_NOTICE);
  });

  it("role grants cannot verify inherited roles", () => {
    expect(interpretGrants(["GRANT `leitor_role`@`%` TO `u`@`%`"], DB)).toBe(ROLE_NOTICE);
  });

  it("unrecognized grant lines cannot be verified", () => {
    expect(interpretGrants(["algo que não é um GRANT"], DB)).toBe(UNCHECKED_NOTICE);
  });

  it("combines warnings, writing first, capped at 500 characters", () => {
    const noticeLocal2 = interpretGrants(["GRANT ALL PRIVILEGES ON *.* TO `root`@`%`"], DB)!;
    expect(noticeLocal2.indexOf(WRITE_NOTICE)).toBeLessThan(noticeLocal2.indexOf(BROAD_READ_NOTICE));
    expect(noticeLocal2.length).toBeLessThanOrEqual(500);
  });

  it("empty grants list cannot be verified", () => {
    expect(interpretGrants([], DB)).toBe(UNCHECKED_NOTICE);
  });
});
