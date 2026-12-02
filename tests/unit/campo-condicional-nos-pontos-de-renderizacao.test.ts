import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const EDITORES = [
  "components/contacts/EditContactDialog.tsx",
  "components/inbox/CRMSidePanel.tsx",
  "components/kanban/LeadFieldsForm.tsx",
];

function source(file: string): string {
  return readFileSync(join(process.cwd(), file), "utf8");
}

describe("the filter lives in the single renderer", () => {
  it("CustomFieldsEditor decides visibility with Visible fields, over the entire list", () => {
    const text = source("components/contacts/CustomFieldsEditor.tsx");
    expect(text, "CustomFieldsEditor não chama camposVisiveis").toMatch(/camposVisiveis\(/);
    expect(text, "o filtro precisa olhar o valor atual, não uma lista fixa").toMatch(
      /camposVisiveis\(fields,\s*value\)/,
    );
  });

  for (const file of EDITORES) {
    it(`${file} renders by CustomFieldsEditor`, () => {
      const text = source(file);
      expect(text, `${file} não importa o CustomFieldsEditor`).toMatch(
        /from "@\/components\/contacts\/CustomFieldsEditor"/,
      );

      expect(text, `${file} mapeia fieldDefs sem passar pelo filtro`).not.toMatch(
        /fieldDefs\.map\(|customFieldDefs\.map\(|fields\.map\(/,
      );
    });
  }

  it("LeadDossier renders lead fields via LeadFieldsForm", () => {
    const text = source("components/kanban/LeadDossier.tsx");
    expect(text).toMatch(/<LeadFieldsForm\b/);
    expect(text).not.toMatch(/fieldDefs\.map\(/);
  });
});

describe("the hidden value remains within the state of each editor", () => {
  const CASES: Array<{ arquivo: string; valor: RegExp }> = [
    { arquivo: "components/contacts/EditContactDialog.tsx", valor: /value=\{customFields/ },
    { arquivo: "components/inbox/CRMSidePanel.tsx", valor: /value=\{customFields/ },
    { arquivo: "components/kanban/LeadFieldsForm.tsx", valor: /value=\{customFields/ },
  ];

  for (const caseValue of CASES) {
    it(`${caseValue.arquivo} delivers the entire values object`, () => {
      expect(source(caseValue.arquivo)).toMatch(caseValue.valor);
    });
  }

  it("the contact record records the complete custom_fields — the hidden field travels in the PATCH", () => {
    const text = source("components/contacts/EditContactDialog.tsx");
    expect(text).toMatch(/payload\.custom_fields\s*=\s*values\.custom_fields/);
  });
});
