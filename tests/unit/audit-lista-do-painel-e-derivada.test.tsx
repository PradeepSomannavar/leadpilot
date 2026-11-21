import * as fs from "node:fs";
import * as path from "node:path";

import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { AuditFiltersAdmin } from "@/components/admin/audit/AuditFiltersAdmin";
import { AUDIT_ACTIONS, type AuditAction } from "@/lib/audit/actions";

const RAIZ = process.cwd();

function leia(relativo: string): string {
  return fs.readFileSync(path.join(RAIZ, relativo), "utf8");
}

/** Todo literal de string do fonte, já sem comentários. */
function literais(fonte: string): string[] {
  const semComentario = fonte
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/.*/g, "");
  return [...semComentario.matchAll(/"([^"\n]*)"/g)].map((m) => m[1]!);
}

/** `contact.field_proposed` sim; `@/lib/audit/actions` e `h-9 gap-1.5` não. */
const FORMA_DE_CODIGO = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/;

const VOCABULARIO = new Set<string>(AUDIT_ACTIONS);

type NaoDegradouParaString<T> = string extends T ? never : true;
const _tipoNaoDegradou: NaoDegradouParaString<AuditAction> = true;
void _tipoNaoDegradou;

describe("audit: a lista do painel é derivada do vocabulário", () => {
  it("o vocabulário foi REALMENTE lido (guarda de vacuidade)", () => {
    expect(
      AUDIT_ACTIONS.length,
      "AUDIT_ACTIONS implausivelmente curto — import quebrado deixaria todo este arquivo verde sobre nada",
    ).toBeGreaterThan(150);
    expect(new Set(AUDIT_ACTIONS).size, "código repetido em AUDIT_ACTIONS").toBe(
      AUDIT_ACTIONS.length,
    );
    // Âncora de conteúdo: se o import trouxesse outro módulo, isto cai.
    expect(AUDIT_ACTIONS).toContain("org.branding_updated");
    expect(AUDIT_ACTIONS).toContain("auth.login_success");
  });

  it("nenhum arquivo do painel voltou a redigitar a lista", () => {
    const dir = path.join(RAIZ, "components/admin/audit");
    const arquivos = fs
      .readdirSync(dir)
      .filter((f) => f.endsWith(".ts") || f.endsWith(".tsx"));

    expect(arquivos.length, "varredura não achou arquivo nenhum em components/admin/audit").toBeGreaterThan(0);

    const copias = arquivos
      .map((f) => ({
        arquivo: f,
        quantos: literais(leia(`components/admin/audit/${f}`)).filter((s) =>
          VOCABULARIO.has(s),
        ).length,
      }))
      .filter((x) => x.quantos > 0);

    expect(
      copias,
      "Arquivo do painel redigitando código de auditoria. A lista tem UMA fonte — " +
        "`AUDIT_ACTIONS` em lib/audit/actions.ts. Toda cópia envelhece: a anterior " +
        "(components/admin/audit/action-codes.ts) parou 120 códigos atrás do que o " +
        "produto emite, e o filtro que não oferece a opção lê-se como 'isso não " +
        "acontece' em vez de 'isso não está aqui'.\n",
    ).toEqual([]);

    expect(
      fs.existsSync(path.join(dir, "action-codes.ts")),
      "components/admin/audit/action-codes.ts voltou a existir — arquivo que existe é arquivo onde alguém volta a digitar strings",
    ).toBe(false);
  });

  it("o painel consome a derivação em vez de literais", () => {
    const fonte = leia("components/admin/audit/AuditFiltersAdmin.tsx");

    expect(
      /import\s*\{[^}]*\bAUDIT_ACTIONS\b[^}]*\}\s*from\s*"@\/lib\/audit\/actions"/.test(fonte),
      "AuditFiltersAdmin.tsx deixou de importar AUDIT_ACTIONS de @/lib/audit/actions",
    ).toBe(true);

    const suspeitos = literais(fonte).filter((s) => FORMA_DE_CODIGO.test(s));
    expect(
      suspeitos,
      "Literal com forma de código de auditoria dentro do componente do filtro. " +
        "Se a lista precisa de exceção, ela se declara em lib/audit/actions.ts, " +
        "onde quem acrescenta código vai olhar.\n",
    ).toEqual([]);
  });

  it("lib/audit/actions.ts não importa nada (é o que o cliente carrega)", () => {
    const fonte = leia("lib/audit/actions.ts");
    const importa = /^\s*(import|require)\b|^\s*export\b[^;]*\bfrom\b/m.exec(fonte);
    expect(
      importa?.[0] ?? null,
      "lib/audit/actions.ts passou a importar algo, e um componente \"use client\" o importa: " +
        "o que for importado aqui viaja para o bundle do browser junto com as 209 strings.\n",
    ).toBeNull();
  });

  it("o popover oferece EXATAMENTE o vocabulário, e a busca recorta a família", () => {
    render(<AuditFiltersAdmin filters={{}} onChange={() => {}} tenants={[]} />);
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));

    const painel = screen.getByRole("dialog");
    const opcoes = () =>
      within(painel)
        .getAllByRole("button")
        .map((b) => b.textContent ?? "");

    // Igualdade de CONJUNTO, não contagem: acrescentar um código no array faz a
    // opção nascer aqui sem tocar em nada — é este caso que prova a derivação.
    expect(new Set(opcoes())).toEqual(new Set(AUDIT_ACTIONS));

    const busca = within(painel).getByPlaceholderText("Search...");
    fireEvent.change(busca, { target: { value: "followup" } });

    const esperado = AUDIT_ACTIONS.filter((a) => a.includes("followup"));
    expect(esperado.length, "vocabulário sem nenhum código de follow-up — caso virou vacuidade").toBeGreaterThan(5);
    expect(new Set(opcoes())).toEqual(new Set(esperado));
  });
});
