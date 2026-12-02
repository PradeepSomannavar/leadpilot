import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  TETO_NOME_DE_SESSAO_WAHA, nomeCurtoDaSessao, nomeDaSessaoCabeNoWaha,
  nomeDaSessaoNovo, podeRenomearSessaoDoWaha,
} from "@/lib/channels/nome-da-sessao";

const ROOT = process.cwd();
const ORG = "20000000-0000-4000-8000-000000000001";
const AJUDANTE = join("lib", "channels", "nome-da-sessao.ts");

const ASSEMBLY_HAND = /`org_\$\{[^}]*slice\(\s*0\s*,\s*8\s*\)/;

const EXCEPTIONS: Record<string, string> = {
  [join("app", "api", "v1", "voice", "sessions", "pair", "route.ts")]: "WaCalls, não WAHA",
};

function scan(dir: string, achados: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (["node_modules", ".next", "dist", "coverage"].includes(entry.name)) continue;
      scan(path, achados);
    } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.(test|spec)\./.test(entry.name)) achados.push(path);
  }
  return achados;
}

describe("WAHA session name fits within the ceiling of 54", () => {
  it("the ceiling is WAHA's `@MaxLength(54)`", () => {
    expect(TETO_NOME_DE_SESSAO_WAHA).toBe(54);
  });
  it("the short shape of the onboard fits comfortably", () => {
    const name = nomeCurtoDaSessao(ORG);
    expect(name).toBe("org_20000000");
    expect(name).toHaveLength(12);
    expect(nomeDaSessaoCabeNoWaha(name)).toBe(true);
  });
  it("the limit is inclusive: 54 fits, 55 doesn't", () => {
    expect(nomeDaSessaoCabeNoWaha("x".repeat(54))).toBe(true);
    expect(nomeDaSessaoCabeNoWaha("x".repeat(55))).toBe(false);
  });
  it("the old shape of the bench (69) extended past the ceiling; today's (45) doesn't", () => {
    const old = `org_${ORG.replaceAll("-", "")}_${ORG.replaceAll("-", "")}`;
    const today = `org_${ORG.replaceAll("-", "").slice(0, 8)}_${ORG.replaceAll("-", "")}`;
    expect(old).toHaveLength(69);
    expect(nomeDaSessaoCabeNoWaha(old)).toBe(false);
    expect(today).toHaveLength(45);
    expect(nomeDaSessaoCabeNoWaha(today)).toBe(true);
  });
  it("refuses character that WAHA also refuses", () => {
    expect(nomeDaSessaoCabeNoWaha("org/slash")).toBe(false);
    expect(nomeDaSessaoCabeNoWaha("org.ponto")).toBe(false);
    expect(nomeDaSessaoCabeNoWaha("")).toBe(false);
    expect(nomeDaSessaoCabeNoWaha("org_1-2")).toBe(true);
  });
  it("the new name reproduces the same format that 0232 generates in the bank", () => {
    const name = nomeDaSessaoNovo(ORG, "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee");
    expect(name).toBe("org_20000000_aaaaaaaabbbbccccddddeeeeeeeeeeee");
    expect(name).toHaveLength(45);
    expect(nomeDaSessaoCabeNoWaha(name)).toBe(true);
  });
  it("no surface assembles the name by hand — the font is one", () => {
    const files = [...scan(join(ROOT, "app")), ...scan(join(ROOT, "lib"))];

    expect(files.length).toBeGreaterThan(200);
    expect(files.some((a) => a.endsWith(join("app", "onboarding", "connect-whatsapp", "page.tsx")))).toBe(true);
    const allowed = (a: string) => a.endsWith(AJUDANTE) || Object.keys(EXCEPTIONS).some((e) => a.endsWith(e));
    expect(files.filter((a) => !allowed(a) && ASSEMBLY_HAND.test(readFileSync(a, "utf8")))).toEqual([]);
  });
  it("both surfaces derive from the helper", () => {
    const screen = readFileSync(join(ROOT, "app", "onboarding", "connect-whatsapp", "page.tsx"), "utf8");
    const session = readFileSync(join(ROOT, "lib", "channels", "onboarding-session.ts"), "utf8");
    expect(screen).toContain("nomeCurtoDaSessao(activeOrg.orgId)");
    expect(session).toContain("nomeCurtoDaSessao(organizationId)");
  });
});

describe("rename only what 0232 would rename", () => {
  it("channel that has never been paired and is not up: you can", () => {
    expect(podeRenomearSessaoDoWaha({ phone_number: null, status: "STARTING" })).toBe(true);
    expect(podeRenomearSessaoDoWaha({ phone_number: null, status: "FAILED" })).toBe(true);
    expect(podeRenomearSessaoDoWaha({ status: "STOPPED" })).toBe(true);
  });
  it("PAIRED channel cannot — even stopped, which is the dangerous case", () => {
    expect(podeRenomearSessaoDoWaha({ phone_number: "5511999990000", status: "STOPPED" })).toBe(false);
    expect(podeRenomearSessaoDoWaha({ phone_number: "5511999990000", status: "STARTING" })).toBe(false);
  });
  it("WORKING channel cannot", () => {
    expect(podeRenomearSessaoDoWaha({ phone_number: null, status: "WORKING" })).toBe(false);
  });
  it("it is the SAME condition as the backfill of 0232, read from the SQL that the clone applies", () => {


    const baseline = readFileSync(join(ROOT, "supabase", "baseline.sql"), "utf8");
    const backfill = baseline.split("\n").find((l) => l.includes("length(waha_session_name) > 54"));
    expect(backfill).toBeDefined();
    expect(backfill).toContain("phone_number is null");
    expect(backfill).toContain("status <> 'WORKING'");
    const source = readFileSync(join(ROOT, AJUDANTE), "utf8");
    expect(source).toContain('(canal.phone_number ?? null) === null && canal.status !== "WORKING"');
  });
});

describe("the session name ceiling lives in the bank, not just in the test", () => {

  const MIGRATION = join(
    ROOT, "supabase", "migrations",
    "20261005090000_0543_teto_do_nome_de_sessao_waha_no_banco.sql",
  );
  const BODY = "create or replace function public.fn_teto_nome_de_sessao_waha()";
  const sqlOfMigration = readFileSync(MIGRATION, "utf8");
  const body = sqlOfMigration.slice(sqlOfMigration.indexOf(BODY)).trim();
  const baseline = readFileSync(join(ROOT, "supabase", "baseline.sql"), "utf8");

  it("the refusal exists: INSERT and rename above the ceiling fall, with the 22023 of the reserve", () => {
    expect(sqlOfMigration).toContain("-- manifest:");
    expect(sqlOfMigration).toContain("before insert or update on public.channel_sessions");
    expect(sqlOfMigration).toContain(
      "raise exception 'waha_session_name_acima_do_teto: % caracteres; o WAHA aceita no máximo 54', length(new.waha_session_name) using errcode='22023'",
    );
    expect(sqlOfMigration).toContain("if tg_op = 'INSERT' then");
    expect(sqlOfMigration).toContain("is distinct from old.waha_session_name");
  });

  it("the 54 in SQL is the SAME as the constant that the code uses — changing it on one side only fails", () => {
    const ceilingInSql = Number(
      body.match(/length\(coalesce\(new\.waha_session_name,''\)\) > (\d+)/)?.[1],
    );
    expect(ceilingInSql).toBe(TETO_NOME_DE_SESSAO_WAHA);
    expect(ceilingInSql).toBe(54);
  });

  it("the baseline appendix ends exactly in the body of the migration — no drift", () => {


    expect(body.length).toBeGreaterThan(300);
    const rowsBaseline = baseline.split("\n");
    let view = -1;
    for (const sentenca of body.split("\n").filter((l) => l.trim().length > 0)) {
      const found = rowsBaseline.findIndex((l, i) => i > view && l === sentenca);
      expect(found, `sentença do corpo ausente no baseline: ${sentenca}`).toBeGreaterThan(view);
      view = found;
    }
  });

  it("the refusal is IF nested in tg_op: `old` is not evaluated inside INSERT", () => {
    expect(body).not.toMatch(/> \d+ and tg_op/);
    // sonda-do-baseline: primeira-de-proposito — the target is the migration SLICE (body, cut into A_CORPO), where this literal exists only once.
    expect(body.indexOf("if tg_op = 'INSERT' then")).toBeGreaterThan(
      body.indexOf("length(coalesce(new.waha_session_name,'')) > 54"),
    );
  });

  it("the old line above the ceiling continues to be updated: the trigger only looks at the name that CHANGES", () => {


    expect(body).toContain("elsif new.waha_session_name is distinct from old.waha_session_name then");
    // sonda-do-baseline: primeira-de-proposito — inside `corpo` the first `elsif` is the rename branch; what comes after belongs to another test.
    const returnsToStart = body.slice(0, body.indexOf("elsif"));
    expect(returnsToStart).not.toContain("is distinct from");
  });

  it("the bench test continues to check the ceiling at the SAME constant", () => {
    const invariante = readFileSync(join(ROOT, "tests", "invariants", "pre-go-live-reservation.test.ts"), "utf8");
    expect(invariante).toContain("toBeLessThanOrEqual(TETO_NOME_DE_SESSAO_WAHA)");
    const newInvariante = readFileSync(
      join(ROOT, "tests", "invariants", "teto-do-nome-de-sessao-no-banco.test.ts"), "utf8",
    );
    expect(newInvariante).toContain("waha_session_name_acima_do_teto");
    expect(newInvariante).toContain("TETO_NOME_DE_SESSAO_WAHA");
  });
});
