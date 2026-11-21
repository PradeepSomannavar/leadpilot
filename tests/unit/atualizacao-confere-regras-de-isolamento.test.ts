import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();
const UPDATE = fs.readFileSync(path.join(RAIZ, "hostgator-setup-kit", "update.sh"), "utf8");

describe("o update.sh guarda a evidência e confere o resultado", () => {
  it("⛔ guarda o log do banco — era ele que estava sendo jogado fora", () => {
    expect(UPDATE).toMatch(/\.deskcomm-banco\.log/);
  });

  it("⛔ confere as regras de isolamento depois de aplicar o banco", () => {
    expect(UPDATE).toMatch(/pg_policy/);
    expect(UPDATE).toMatch(/faltando=/);
  });

  it("⛔ e GRITA quando falta — silêncio aqui é uma tela vazia lá", () => {
    const bloco = UPDATE.slice(UPDATE.indexOf("REGRAS DE ISOLAMENTO AUSENTES"));
    expect(bloco.slice(0, 600)).toMatch(/VAZIA/i);
    expect(UPDATE).toMatch(/c_red "⛔ REGRAS DE ISOLAMENTO AUSENTES/);
  });

  it("⛔ NÃO reaplica o arquivo inteiro — isso não converge", () => {
    expect(UPDATE).not.toMatch(/Tentando aplicar o banco mais uma vez/);
    expect(UPDATE).toMatch(/Recriando exatamente as que faltam/);
  });

  it("⛔ e PARA quando ainda falta — não devolve o CRM ao ar quebrado", () => {
    const bloco = UPDATE.slice(UPDATE.indexOf("REGRAS DE ISOLAMENTO AUSENTES"));
    expect(bloco.slice(0, 1200)).toMatch(/REGRAS_FALTANDO="\$faltando"/);
    expect(bloco.slice(0, 1200)).toMatch(/\bexit 1\b/);
  });

  it("⛔ para quem fala com o banco ANTES de aplicar, e pendura o trap", () => {
    const pausa = UPDATE.indexOf("pausar_o_que_fala_com_o_banco");
    const aplica = UPDATE.indexOf('reaplicar_baseline "$PROJECT_DIR/supabase/baseline.sql"');
    expect(pausa).toBeGreaterThan(-1);
    expect(aplica).toBeGreaterThan(pausa);
    expect(UPDATE).toMatch(/trap restaurar_servicos EXIT/);
  });
});

/** Extrai o programa awk do `update.sh` — a régua de verdade, não uma cópia. */
function programaAwk(): string {
  const i = UPDATE.indexOf("esperadas=\"$(awk '");
  const j = UPDATE.indexOf("' supabase/baseline.sql", i);
  return UPDATE.slice(i + "esperadas=\"$(awk '".length, j);
}

const temAwk = (() => {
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

describe.skipIf(!temAwk)("a régua: vale a ÚLTIMA operação de cada regra", () => {
  function esperadas(sql: string): string[] {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "regua-"));
    const arq = path.join(dir, "b.sql");
    fs.writeFileSync(arq, sql, "utf8");
    try {
      const out = execFileSync("awk", [programaAwk(), arq], { encoding: "utf8" });
      return out.split("\n").map((l) => l.trim()).filter(Boolean).sort();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  it("regra criada e não apagada depois: É esperada", () => {
    expect(esperadas(`create policy "x_select" on public.x for select using (true);`)).toEqual([
      "x_select|x",
    ]);
  });

  it("⛔ regra criada e APAGADA depois: NÃO é esperada", () => {
    expect(
      esperadas(
        `create policy "velha" on public.x for all using (true);\n` +
          `drop policy if exists "velha" on public.x;\n` +
          `create policy "nova" on public.x for select using (true);`,
      ),
    ).toEqual(["nova|x"]);
  });

  it("regra apagada e recriada depois: É esperada — é o padrão do baseline", () => {
    expect(
      esperadas(
        `drop policy if exists "x_select" on public.x;\n` +
          `create policy "x_select" on public.x for select using (true);`,
      ),
    ).toEqual(["x_select|x"]);
  });

  it("aceita com e sem aspas — o baseline usa as duas formas", () => {
    expect(
      esperadas(
        `create policy "com_aspas" on public.a for select using (true);\n` +
          `create policy sem_aspas on public.b for all using (true);`,
      ),
    ).toEqual(["com_aspas|a", "sem_aspas|b"]);
  });

  it("CONTROLE: sem regra nenhuma, devolve vazio", () => {
    expect(esperadas(`select 1;`)).toEqual([]);
  });
});

function programaAwkRecria(): string {
  const abre = "recria=\"$(awk '";
  const i = UPDATE.indexOf(abre);
  const j = UPDATE.indexOf(`' "$faltam_arq" supabase/baseline.sql`, i);
  return UPDATE.slice(i + abre.length, j);
}

describe.skipIf(!temAwk)("recriar o que falta: o comando INTEIRO, nunca o nome", () => {
  function recria(sql: string, faltantes: string[]): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "recria-"));
    const b = path.join(dir, "b.sql");
    const f = path.join(dir, "faltam.txt");
    fs.writeFileSync(b, sql, "utf8");
    fs.writeFileSync(f, faltantes.join("\n") + "\n", "utf8");
    try {
      return execFileSync("awk", [programaAwkRecria(), f, b], { encoding: "utf8" });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  it("GUARDA DE VACUIDADE: o programa foi mesmo encontrado no script", () => {
    expect(programaAwkRecria()).toMatch(/create policy/);
    expect(programaAwkRecria().length).toBeGreaterThan(100);
  });

  it("devolve o comando completo da regra que falta", () => {
    const saida = recria(`create policy "x_select" on public.x for select using (true);\n`, [
      "x_select|x",
    ]);
    expect(saida).toMatch(/create policy "x_select" on public\.x for select using \(true\);/);
  });

  it("⛔ comando de VÁRIAS LINHAS vem inteiro — senão o SQL sai quebrado", () => {
    const saida = recria(
      `create policy "y_all" on public.y\n  for all\n  using (fn_user_org_ids() @> array[organization_id]);\n`,
      ["y_all|y"],
    );
    expect(saida).toMatch(/for all/);
    expect(saida).toMatch(/fn_user_org_ids/);
    expect(saida.trim().endsWith(";")).toBe(true);
  });

  it("⛔ NÃO devolve regra que o arquivo apaga depois — é decisão deliberada", () => {
    const saida = recria(
      `create policy "velha" on public.z for all using (true);\n` +
        `drop policy if exists "velha" on public.z;\n`,
      ["velha|z"],
    );
    expect(saida.trim()).toBe("");
  });

  it("devolve SÓ o que foi pedido, nunca o arquivo inteiro", () => {
    const saida = recria(
      `create policy "a1" on public.a for select using (true);\n` +
        `create policy "b1" on public.b for select using (true);\n`,
      ["a1|a"],
    );
    expect(saida).toMatch(/a1/);
    expect(saida).not.toMatch(/b1/);
  });

  it("⛔ SABOTAGEM: regra que o arquivo não declara NÃO é inventada", () => {
    const saida = recria(`create policy "existe" on public.a for select using (true);\n`, [
      "sumida|b",
    ]);
    expect(saida.trim()).toBe("");
  });

  it("CONTROLE: nada faltando devolve vazio", () => {
    expect(recria(`create policy "a1" on public.a for select using (true);\n`, []).trim()).toBe("");
  });

  describe.skipIf(!temAwk)("⛔ a conferência não depende do locale de quem roda", () => {
    // O script roda `bash` (usa substituição de processo), então o teste também.
    const BASH = "bash";

    /** A ordenação, com o prefixo que estiver lá — `LC_ALL=C` ou nada. */
    function ordenacao(): string {
      const m = UPDATE.match(/(?:\S+=\S+ )?sort -u/);
      return m ? m[0] : "sort -u";
    }

    /** A linha que compara, inteira e como está no script. */
    function linhaDeComparacao(): string {
      const linha = UPDATE.split("\n").find((l) => l.includes("faltando=") && l.includes("comm -23"));
      return (linha ?? 'faltando="$(comm -23 "$a" "$b")"').trim();
    }

    /** O script sem o pin — a forma SABOTADA, para medir o ambiente. */
    const semPin = (s: string) => s.replace(/\bLC_ALL=\S+ /g, "").replace(/\bLC_COLLATE=\S+ /g, "");

    const reclamou = (stderr: string): boolean => stderr.trim().length > 0;

    function comparar(
      a: string[],
      b: string[],
      ordem: string,
      comparacao: string,
      locale: string | undefined,
    ): { faltando: string[]; stderr: string } {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "colacao-"));
      const err = path.join(dir, "err");
      // A linha REAL do script, com as listas que vierem — nunca uma cópia da
      // régua. `esperadas`/`existentes` são ordenadas antes, como no script.
      const script = [
        `esperadas="$(printf '%s\\n' "$A" | ${ordem})"`,
        `existentes="$(printf '%s\\n' "$B" | ${ordem})"`,
        comparacao,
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

    /** As regras que a conferência ESPERA — a régua awk do próprio script. */
    function esperadas(): string[] {
      const baseline = path.join(RAIZ, "supabase", "baseline.sql");
      const out = execFileSync("awk", [programaAwk(), baseline], {
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024,
      });
      return out.split("\n").map((l) => l.trim()).filter(Boolean);
    }

    function todasAsPoliticasDePublic(): string[] {
      const sql = fs.readFileSync(path.join(RAIZ, "supabase", "baseline.sql"), "utf8");
      const achadas = sql.matchAll(
        /create policy\s+"?([A-Za-z0-9_]+)"?\s+on\s+"?public"?\s*\.\s*"?([A-Za-z0-9_]+)"?/gi,
      );
      return [...new Set([...achadas].map((m) => `${m[1]}|${m[2]}`))];
    }

    function localeHostil(esperadas: string[], existentes: string[]): string | undefined {
      let disponiveis: string[] = [];
      try {
        disponiveis = execFileSync("locale", ["-a"], { encoding: "utf8" })
          .split("\n")
          .map((l) => l.trim())
          .filter((l) => l && !/^(C|POSIX|C\.(UTF-8|utf8))$/i.test(l));
      } catch {
        return undefined;
      }
      for (const loc of disponiveis) {
        // Sonda: a mesma comparação SEM o pin, com o locale candidato.
        const r = comparar(esperadas, existentes, "sort -u", semPin(linhaDeComparacao()), loc);
        if (reclamou(r.stderr) || r.faltando.length > 0) return loc;
      }
      return undefined;
    }

    it("GUARDA DE VACUIDADE: o script tem o pin, e a linha foi achada", () => {
      expect(linhaDeComparacao()).toMatch(/comm -23/);
      expect(linhaDeComparacao()).toMatch(/LC_ALL=C/);
      expect(ordenacao()).toMatch(/LC_ALL=C sort -u/);
    });

    it("⛔ TODA comparação e TODA ordenação da conferência carregam o pin", () => {
      const comComm = UPDATE.split("\n").filter((l) => /\bcomm -23/.test(l));
      expect(comComm.length).toBeGreaterThan(0);
      for (const l of comComm) expect(l).toMatch(/LC_ALL=C comm -23/);

      const ordenacoes = UPDATE.split("\n").filter((l) => /\bsort -u/.test(l));
      expect(ordenacoes.length).toBeGreaterThan(0);
      for (const l of ordenacoes) expect(l).toMatch(/LC_ALL=C sort -u/);
    });

    it("⛔ com o banco ÍNTEGRO, a conferência não acusa nada — em qualquer locale", () => {
      const regras = esperadas();
      const noBanco = todasAsPoliticasDePublic();
      expect(regras.length).toBeGreaterThan(50); // o baseline real tem centenas
      // A forma do banco íntegro: tudo que a régua espera ESTÁ lá, e há mais.
      expect(noBanco.length).toBeGreaterThan(regras.length);
      for (const r of regras) expect(noBanco).toContain(r);

      const hostil = localeHostil(regras, noBanco);
      const locais = hostil ? [hostil, undefined] : [undefined];

      for (const loc of locais) {
        const r = comparar(regras, noBanco, ordenacao(), linhaDeComparacao(), loc);
        expect(r.stderr).toBe("");
        expect(r.faltando).toEqual([]);
      }
    });

    it("⛔ SABOTAGEM: sem o pin, as mesmas listas acusam regra que existe", () => {
      const regras = esperadas();
      const noBanco = todasAsPoliticasDePublic();
      const hostil = localeHostil(regras, noBanco);
      if (!hostil) return; // declarado no PR: sem locale hostil, não medido

      const r = comparar(regras, noBanco, "sort -u", semPin(linhaDeComparacao()), hostil);
      // O `comm` reclamou — em português aqui (uutils), em inglês no GNU.
      // Citar a frase de um dos dois amarraria o caso ao ambiente de quem roda.
      expect(r.stderr.trim()).not.toBe("");
      expect(r.faltando.length).toBeGreaterThan(0);
      // E o que ele acusa existe de verdade no banco — é alarme falso, que é o
      // que dói: a tela manda procurar uma regra que nunca faltou.
      for (const f of r.faltando) expect(noBanco).toContain(f);
    });
  });

  it("CONTROLE VIVO: contra o baseline REAL, recria uma regra de verdade", () => {
    const baseline = path.join(RAIZ, "supabase", "baseline.sql");
    expect(fs.readFileSync(baseline, "utf8")).toMatch(/create policy "crm_leads_select"/);

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "recria-real-"));
    const f = path.join(dir, "faltam.txt");
    fs.writeFileSync(f, "crm_leads_select|crm_leads\n", "utf8");
    try {
      const saida = execFileSync("awk", [programaAwkRecria(), f, baseline], {
        encoding: "utf8",
      });
      expect(saida).toMatch(/create policy "crm_leads_select" on public\.crm_leads/);
      expect(saida.trim().endsWith(";")).toBe(true);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
