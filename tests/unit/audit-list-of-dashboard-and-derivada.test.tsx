import * as fs from "node:fs";
import * as path from "node:path";

import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { AuditFiltersAdmin } from "@/components/admin/audit/AuditFiltersAdmin";
import { AUDIT_ACTIONS, type AuditAction } from "@/lib/audit/actions";

const ROOT = process.cwd();

function read(relativo: string): string {
  return fs.readFileSync(path.join(ROOT, relativo), "utf8");
}


function literals(source: string): string[] {
  const withoutComment = source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/.*/g, "");
  return [...withoutComment.matchAll(/"([^"\n]*)"/g)].map((m) => m[1]!);
}


const SHAPE_OF_CODE = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/;

const VOCABULARY = new Set<string>(AUDIT_ACTIONS);

type NotDegradouToString<T> = string extends T ? never : true;
const type_not_Degradou: NotDegradouToString<AuditAction> = true;
void type_not_Degradou;

describe("audit: panel list is derived from vocabulary", () => {
  it("vocabulary was REALLY read (void guard)", () => {
    expect(
      AUDIT_ACTIONS.length,
      "AUDIT_ACTIONS implausivelmente curto — import quebrado deixaria todo este arquivo verde sobre nada",
    ).toBeGreaterThan(150);
    expect(new Set(AUDIT_ACTIONS).size, "código repetido em AUDIT_ACTIONS").toBe(
      AUDIT_ACTIONS.length,
    );

    expect(AUDIT_ACTIONS).toContain("org.branding_updated");
    expect(AUDIT_ACTIONS).toContain("auth.login_success");
  });

  it("no panel files re-entered the list", () => {
    const dir = path.join(ROOT, "components/admin/audit");
    const files = fs
      .readdirSync(dir)
      .filter((f) => f.endsWith(".ts") || f.endsWith(".tsx"));

    expect(files.length, "varredura não achou arquivo nenhum em components/admin/audit").toBeGreaterThan(0);

    const copias = files
      .map((f) => ({
        arquivo: f,
        quantos: literals(read(`components/admin/audit/${f}`)).filter((s) =>
          VOCABULARY.has(s),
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

  it("panel consumes derivation instead of literals", () => {
    const source = read("components/admin/audit/AuditFiltersAdmin.tsx");

    expect(
      /import\s*\{[^}]*\bAUDIT_ACTIONS\b[^}]*\}\s*from\s*"@\/lib\/audit\/actions"/.test(source),
      "AuditFiltersAdmin.tsx deixou de importar AUDIT_ACTIONS de @/lib/audit/actions",
    ).toBe(true);

    const suspeitos = literals(source).filter((s) => SHAPE_OF_CODE.test(s));
    expect(
      suspeitos,
      "Literal com forma de código de auditoria dentro do componente do filtro. " +
        "Se a lista precisa de exceção, ela se declara em lib/audit/actions.ts, " +
        "onde quem acrescenta código vai olhar.\n",
    ).toEqual([]);
  });

  it("lib/audit/actions.ts doesn't matter at all (it's what the client loads)", () => {
    const source = read("lib/audit/actions.ts");
    const matters = /^\s*(import|require)\b|^\s*export\b[^;]*\bfrom\b/m.exec(source);
    expect(
      matters?.[0] ?? null,
      "lib/audit/actions.ts passou a importar algo, e um componente \"use client\" o importa: " +
        "o que for importado aqui viaja para o bundle do browser junto com as 209 strings.\n",
    ).toBeNull();
  });

  it("the popover offers EXACTLY the vocabulary, and the search cuts out the family", () => {
    render(<AuditFiltersAdmin filters={{}} onChange={() => {}} tenants={[]} />);
    fireEvent.click(screen.getByRole("button", { name: "Actions" }));

    const panel = screen.getByRole("dialog");
    const options = () =>
      within(panel)
        .getAllByRole("button")
        .map((b) => b.textContent ?? "");



    expect(new Set(options())).toEqual(new Set(AUDIT_ACTIONS));

    const search = within(panel).getByPlaceholderText("Search...");
    fireEvent.change(search, { target: { value: "followup" } });

    const expected = AUDIT_ACTIONS.filter((a) => a.includes("followup"));
    expect(expected.length, "vocabulário sem nenhum código de follow-up — caso virou vacuidade").toBeGreaterThan(5);
    expect(new Set(options())).toEqual(new Set(expected));
  });
});
