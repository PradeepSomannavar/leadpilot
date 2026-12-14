import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const UPDATE = fs.readFileSync(path.join(ROOT, "hostgator-setup-kit", "update.sh"), "utf8");

function missingRulesBlock(): string {
  const opening =
    '  if [ -n "$faltando" ]; then\n' +
    '    c_red "⛔ ISOLATION RULES MISSING';
  const success = '\n  else\n    c_grn "✓ regras de isolamento conferidas';
  const start = UPDATE.indexOf(opening);
  expect(start, "final missing-rules branch was not found").toBeGreaterThan(-1);
  const end = UPDATE.indexOf(success, start);
  expect(end, "success branch boundary was not found").toBeGreaterThan(start);
  return UPDATE.slice(start, end);
}

describe("update.sh saves the evidence and checks the result", () => {
  it("⛔ keep the bank log — it was the one that was being thrown away", () => {
    expect(UPDATE).toMatch(/\.deskcomm-banco\.log/);
  });

  it("⛔ check the isolation rules after applying the bank", () => {
    expect(UPDATE).toMatch(/pg_policy/);
    expect(UPDATE).toMatch(/faltando=/);
  });

  it("⛔ and SCREAMS when missing — silence here is an empty screen there", () => {
    const block = missingRulesBlock();
    expect(block).toMatch(/EMPTY/i);
    expect(block).toMatch(/c_red "⛔ ISOLATION RULES MISSING/);
  });

  it("⛔ DO NOT reapply the entire file — this does not converge", () => {
    expect(UPDATE).not.toMatch(/Tentando aplicar o banco mais uma vez/);
    expect(UPDATE).toMatch(/Recriando exatamente as que faltam/);
  });

  it("⛔ and FOR when it is still missing — does not return the CRM to broken air", () => {
    const block = missingRulesBlock();
    expect(block).toMatch(/^\s*REGRAS_FALTANDO="\$faltando"\s*$/m);
    expect(block).toMatch(/^\s*exit 1\s*$/m);
    expect(block).not.toMatch(/^\s*religar_o_supabase\s*$/m);
  });

  it("⛔ for those who talk to the bank BEFORE applying, and hang the trap", () => {
    const pause = UPDATE.indexOf("pausar_o_que_fala_com_o_banco");
    const applies = UPDATE.indexOf('reaplicar_baseline "$PROJECT_DIR/supabase/baseline.sql"');
    expect(pause).toBeGreaterThan(-1);
    expect(applies).toBeGreaterThan(pause);
    expect(UPDATE).toMatch(/trap restaurar_servicos EXIT/);
  });
});


function programAwk(): string {
  const i = UPDATE.indexOf("esperadas=\"$(awk '");
  const j = UPDATE.indexOf("' supabase/baseline.sql", i);
  return UPDATE.slice(i + "esperadas=\"$(awk '".length, j);
}

const hasAwk = (() => {
  try {
    execFileSync("awk", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    try {
      execFileSync("awk", ["-W", "version"], { stdio: "ignore" });
      return true;
    } catch {
      return false;
    }
  }
})();

describe.skipIf(!hasAwk)("the ruler: the LAST operation of each rule is valid", () => {
  function expected(sql: string): string[] {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "regua-"));
    const arq = path.join(dir, "b.sql");
    fs.writeFileSync(arq, sql, "utf8");
    try {
      const out = execFileSync("awk", [programAwk(), arq], { encoding: "utf8" });
      return out.split("\n").map((l) => l.trim()).filter(Boolean).sort();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  it("rule created and not deleted later: Expected", () => {
    expect(expected(`create policy "x_select" on public.x for select using (true);`)).toEqual([
      "x_select|x",
    ]);
  });

  it("⛔ rule created and later DELETED: NOT expected", () => {
    expect(
      expected(
        `create policy "velha" on public.x for all using (true);\n` +
          `drop policy if exists "velha" on public.x;\n` +
          `create policy "nova" on public.x for select using (true);`,
      ),
    ).toEqual(["nova|x"]);
  });

  it("rule deleted and recreated later: It is expected — it is the baseline pattern", () => {
    expect(
      expected(
        `drop policy if exists "x_select" on public.x;\n` +
          `create policy "x_select" on public.x for select using (true);`,
      ),
    ).toEqual(["x_select|x"]);
  });

  it("accepts with and without quotes — the baseline uses both forms", () => {
    expect(
      expected(
        `create policy "com_aspas" on public.a for select using (true);\n` +
          `create policy sem_aspas on public.b for all using (true);`,
      ),
    ).toEqual(["com_aspas|a", "sem_aspas|b"]);
  });

  it("CONTROL: without any rules, returns empty", () => {
    expect(expected(`select 1;`)).toEqual([]);
  });
});

function programAwkRecreates(): string {
  const opens = "recria=\"$(awk '";
  const i = UPDATE.indexOf(opens);
  const j = UPDATE.indexOf(`' "$faltam_arq" supabase/baseline.sql`, i);
  return UPDATE.slice(i + opens.length, j);
}

describe.skipIf(!hasAwk)("recreate what is missing: the ENTIRE command, never the name", () => {
  function recreates(sql: string, faltantes: string[]): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "recria-"));
    const b = path.join(dir, "b.sql");
    const f = path.join(dir, "faltam.txt");
    fs.writeFileSync(b, sql, "utf8");
    fs.writeFileSync(f, faltantes.join("\n") + "\n", "utf8");
    try {
      return execFileSync("awk", [programAwkRecreates(), f, b], { encoding: "utf8" });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  it("VACUITY GUARD: the program was actually found in the script", () => {
    expect(programAwkRecreates()).toMatch(/create policy/);
    expect(programAwkRecreates().length).toBeGreaterThan(100);
  });

  it("returns the complete command of the missing rule", () => {
    const output = recreates(`create policy "x_select" on public.x for select using (true);\n`, [
      "x_select|x",
    ]);
    expect(output).toMatch(/create policy "x_select" on public\.x for select using \(true\);/);
  });

  it("⛔ MULTIPLE LINES command comes in one piece — otherwise the SQL will be broken", () => {
    const output = recreates(
      `create policy "y_all" on public.y\n  for all\n  using (fn_user_org_ids() @> array[organization_id]);\n`,
      ["y_all|y"],
    );
    expect(output).toMatch(/for all/);
    expect(output).toMatch(/fn_user_org_ids/);
    expect(output.trim().endsWith(";")).toBe(true);
  });

  it("⛔ DOES NOT return a rule that the file later deletes — it is a deliberate decision", () => {
    const output = recreates(
      `create policy "velha" on public.z for all using (true);\n` +
        `drop policy if exists "velha" on public.z;\n`,
      ["velha|z"],
    );
    expect(output.trim()).toBe("");
  });

  it("returns ONLY what was requested, never the entire file", () => {
    const output = recreates(
      `create policy "a1" on public.a for select using (true);\n` +
        `create policy "b1" on public.b for select using (true);\n`,
      ["a1|a"],
    );
    expect(output).toMatch(/a1/);
    expect(output).not.toMatch(/b1/);
  });

  it("⛔ SABOTAGE: rule that the file does not declare is NOT invented", () => {
    const output = recreates(`create policy "existe" on public.a for select using (true);\n`, [
      "sumida|b",
    ]);
    expect(output.trim()).toBe("");
  });

  it("CONTROL: nothing missing returns empty", () => {
    expect(recreates(`create policy "a1" on public.a for select using (true);\n`, []).trim()).toBe("");
  });

  describe.skipIf(!hasAwk)("⛔ the conference does not depend on the location of the host", () => {

    const BASH = "bash";


    function ordering(): string {
      const m = UPDATE.match(/(?:\S+=\S+ )?sort -u/);
      return m ? m[0] : "sort -u";
    }


    function rowOfComparison(): string {
      const row = UPDATE.split("\n").find((l) => l.includes("faltando=") && l.includes("comm -23"));
      return (row ?? 'faltando="$(comm -23 "$a" "$b")"').trim();
    }


    const withoutPin = (s: string) => s.replace(/\bLC_ALL=\S+ /g, "").replace(/\bLC_COLLATE=\S+ /g, "");

    const reclamou = (stderr: string): boolean => stderr.trim().length > 0;

    function compare(
      a: string[],
      b: string[],
      order: string,
      comparison: string,
      locale: string | undefined,
    ): { faltando: string[]; stderr: string } {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "colacao-"));
      const err = path.join(dir, "err");


      const script = [
        `esperadas="$(printf '%s\\n' "$A" | ${order})"`,
        `existentes="$(printf '%s\\n' "$B" | ${order})"`,
        comparison,
        `printf '%s' "$faltando"`,
      ].join("\n");
      const env: NodeJS.ProcessEnv = { ...process.env, A: a.join("\n"), B: b.join("\n") };
      const colacao = locale ?? env.LC_ALL;
      delete env.LC_ALL;
      if (colacao) {
        env.LC_COLLATE = colacao;
        env.LC_CTYPE = colacao;
      }
      env.LC_MESSAGES = "C";
      try {
        const out = execFileSync(BASH, ["-c", script], {
          encoding: "utf8",
          maxBuffer: 64 * 1024 * 1024,
          env,
          stdio: ["ignore", "pipe", fs.openSync(err, "w")],
        });
        return {
          faltando: out.split("\n").map((l) => l.trim()).filter(Boolean),
          stderr: fs.readFileSync(err, "utf8"),
        };
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }


    function expected(): string[] {
      const baseline = path.join(ROOT, "supabase", "baseline.sql");
      const out = execFileSync("awk", [programAwk(), baseline], {
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024,
      });
      return out.split("\n").map((l) => l.trim()).filter(Boolean);
    }

    function allPoliciesOfPublic(): string[] {
      const sql = fs.readFileSync(path.join(ROOT, "supabase", "baseline.sql"), "utf8");
      const achadas = sql.matchAll(
        /create policy\s+"?([A-Za-z0-9_]+)"?\s+on\s+"?public"?\s*\.\s*"?([A-Za-z0-9_]+)"?/gi,
      );
      return [...new Set([...achadas].map((m) => `${m[1]}|${m[2]}`))];
    }

    function localeHostil(expected: string[], existing: string[]): string | undefined {
      let available: string[] = [];
      try {
        available = execFileSync("locale", ["-a"], { encoding: "utf8" })
          .split("\n")
          .map((l) => l.trim())
          .filter((l) => l && !/^(C|POSIX|C\.(UTF-8|utf8))$/i.test(l));
      } catch {
        return undefined;
      }
      for (const loc of available) {

        const r = compare(expected, existing, "sort -u", withoutPin(rowOfComparison()), loc);
        if (reclamou(r.stderr) || r.faltando.length > 0) return loc;
      }
      return undefined;
    }

    it("VACUITY GUARD: the script has the pin, and the line has been found", () => {
      expect(rowOfComparison()).toMatch(/comm -23/);
      expect(rowOfComparison()).toMatch(/LC_ALL=C/);
      expect(ordering()).toMatch(/LC_ALL=C sort -u/);
    });

    it("⛔ EVERY comparison and EVERY ordering of the conference carries the pin", () => {
      const withComm = UPDATE.split("\n").filter((l) => /\bcomm -23/.test(l));
      expect(withComm.length).toBeGreaterThan(0);
      for (const l of withComm) expect(l).toMatch(/LC_ALL=C comm -23/);

      const ordenacoes = UPDATE.split("\n").filter((l) => /\bsort -u/.test(l));
      expect(ordenacoes.length).toBeGreaterThan(0);
      for (const l of ordenacoes) expect(l).toMatch(/LC_ALL=C sort -u/);
    });

    it("⛔ with the INTEGRO bank, the conference does not reveal anything — in any location", () => {
      const rules = expected();
      const inDatabase = allPoliciesOfPublic();
      expect(rules.length).toBeGreaterThan(50);

      expect(inDatabase.length).toBeGreaterThan(rules.length);
      for (const r of rules) expect(inDatabase).toContain(r);

      const hostil = localeHostil(rules, inDatabase);
      const locais = hostil ? [hostil, undefined] : [undefined];

      for (const loc of locais) {
        const r = compare(rules, inDatabase, ordering(), rowOfComparison(), loc);
        expect(r.stderr).toBe("");
        expect(r.faltando).toEqual([]);
      }
    });

    it("⛔ SABOTAGE: without the pin, the same lists accuse the rule that exists", () => {
      const rules = expected();
      const inDatabase = allPoliciesOfPublic();
      const hostil = localeHostil(rules, inDatabase);
      if (!hostil) return;

      const r = compare(rules, inDatabase, "sort -u", withoutPin(rowOfComparison()), hostil);


      expect(r.stderr.trim()).not.toBe("");
      expect(r.faltando.length).toBeGreaterThan(0);


      for (const f of r.faltando) expect(inDatabase).toContain(f);
    });
  });

  it("LIVE CONTROL: against the REAL baseline, recreates a real rule", () => {
    const baseline = path.join(ROOT, "supabase", "baseline.sql");
    expect(fs.readFileSync(baseline, "utf8")).toMatch(/create policy "crm_leads_select"/);

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "recria-real-"));
    const f = path.join(dir, "faltam.txt");
    fs.writeFileSync(f, "crm_leads_select|crm_leads\n", "utf8");
    try {
      const output = execFileSync("awk", [programAwkRecreates(), f, baseline], {
        encoding: "utf8",
      });
      expect(output).toMatch(/create policy "crm_leads_select" on public\.crm_leads/);
      expect(output.trim().endsWith(";")).toBe(true);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
