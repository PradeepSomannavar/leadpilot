import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { COLUNAS_DE_CPF_DO_CONTATO } from "@/lib/automation/conditions";
import { renderTemplate } from "@/lib/automation/template";
import { renderizarTextoDeFollowup } from "@/lib/automation/texto-do-followup";
import { RESOLVEDORES } from "@/lib/variaveis/catalogo";
import { resolverVariaveis, type QuandoVazio } from "@/lib/variaveis/resolvedor";

const SECRET = "52998224725";
const POLICIES: readonly QuandoVazio[] = ["vazio", "literal", "remover", "pular"];


function contextWithDocument(): Record<string, unknown> {
  const contact: Record<string, unknown> = { id: "c1", name: "Ana Souza" };
  for (const path of COLUNAS_DE_CPF_DO_CONTATO) {
    contact[path.slice("contact.".length)] = `${SECRET}-${path}`;
  }
  return { contact: contact, lead: { title: "Plano Pro", custom_fields: {} } };
}


function formsOfAsk(path: string): string[] {
  const column = path.slice("contact.".length);
  return [
    `{{${path}}}`,
    `{{ ${path.toUpperCase()} }}`,
    `{{${path}|"sem documento"}}`,
    `{{${path}|data}}`,
    `{{${path}|data:dd/mm/aaaa}}`,
    `{{${column}}}`,
  ];
}

describe("the guard exists and is not empty", () => {
  it("the contact's two CPF columns are in the list", () => {
    expect([...COLUNAS_DE_CPF_DO_CONTATO].sort()).toEqual(
      expect.arrayContaining(["contact.cpf_encrypted", "contact.cpf_hash"]),
    );
  });

  it("every document column of the contact schema is in the list", () => {
    const baseline = readFileSync(join(__dirname, "..", "..", "supabase", "baseline.sql"), "utf8");
    const creation = /CREATE TABLE IF NOT EXISTS "public"\."contacts" \(([\s\S]*?)\n\);/.exec(baseline);
    expect(creation, "CREATE TABLE de contacts não encontrado no baseline").not.toBeNull();
    const columns = new Set(
      [...(creation?.[1] ?? "").matchAll(/^\s+"(\w+)"\s/gm)].map((m) => m[1] as string),
    );

    for (const command of baseline.split(";")) {
      if (!/alter\s+table\s+(?:only\s+)?"?public"?\."?contacts"?\s/i.test(command)) continue;
      for (const m of command.matchAll(/add\s+column\s+(?:if\s+not\s+exists\s+)?"?(\w+)"?/gi)) {
        columns.add(m[1] as string);
      }
    }
    const ofDocument = [...columns].filter((c) =>
      /cpf|cnpj|documento|document|passaporte|passport|(^|_)rg($|_)/i.test(c),
    );

    expect(ofDocument).toEqual(expect.arrayContaining(["cpf_hash", "cpf_encrypted"]));
    for (const column of ofDocument) {
      expect(
        COLUNAS_DE_CPF_DO_CONTATO.has(`contact.${column}`),
        `contacts.${column} é documento e não está em COLUNAS_DE_CPF_DO_CONTATO`,
      ).toBe(true);
    }
  });
});

describe("the resolver never puts the document in the text", () => {
  it("in every source, every policy and every way of asking", () => {
    const context = contextWithDocument();
    for (const path of COLUNAS_DE_CPF_DO_CONTATO) {
      for (const shape of formsOfAsk(path)) {
        for (const source of RESOLVEDORES) {
          for (const whenEmpty of POLICIES) {
            const { texto: text } = resolverVariaveis(`[${shape}]`, context, { fonte: source, quandoVazio: whenEmpty });
            expect(text, `${shape} · ${source} · ${whenEmpty}`).not.toContain(SECRET);
          }
        }
      }
    }
  });

  it("in automation, the column comes out EMPTY — not even the reserve fills it", () => {
    const context = contextWithDocument();
    for (const path of COLUNAS_DE_CPF_DO_CONTATO) {
      for (const shape of formsOfAsk(path)) {
        expect(renderTemplate(`[${shape}]`, context), shape).toBe("[]");
      }
    }
  });

  it("text follow-up (remove policy) also does not take", () => {
    const context = contextWithDocument();
    for (const path of COLUNAS_DE_CPF_DO_CONTATO) {
      const text = renderizarTextoDeFollowup(`Oi {{primeiro_nome}}, CPF {{${path}}}.`, context);
      expect(text).toBe("Oi Ana, CPF.");
    }
  });

  it("the rest of the message continues to resolve (the guard does not silence the sentence)", () => {
    expect(renderTemplate("Oi {{nome}} [{{contact.cpf_hash}}]", contextWithDocument())).toBe(
      "Oi Ana Souza []",
    );
  });
});
