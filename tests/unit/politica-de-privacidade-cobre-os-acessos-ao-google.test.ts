import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { RAIZ_DO_REPO, arquivosDeCodigo, caminhoRelativo } from "./helpers/varrer-codigo";

const POLICY = "app/legal/privacy/page.tsx";


const SCOPES_DECLARED: Record<string, string> = {
  "calendar.events": "Google Calendar:",
  "calendar.readonly": "Google Calendar:",
  "meetings.space.created": "Google Meet:",
  adwords: "Google Ads:",
  datamanager: "Google Ads:",
};

function scopesOrdersByCode(): Map<string, string[]> {
  const achados = new Map<string, string[]>();
  for (const file of arquivosDeCodigo(["app", "lib"])) {
    const text = readFileSync(file, "utf8");
    for (const m of text.matchAll(/googleapis\.com\/auth\/([a-z][a-z0-9._-]*)/g)) {
      const scope = m[1];
      if (!scope) continue;
      achados.set(scope, [...(achados.get(scope) ?? []), caminhoRelativo(file)]);
    }
  }
  return achados;
}

describe("the privacy policy covers access to Google", () => {
  const orders = scopesOrdersByCode();
  const policy = readFileSync(path.join(RAIZ_DO_REPO, POLICY), "utf8");

  it("the scan found the scopes that the product asks for (control against vacuum zero)", () => {
    expect([...orders.keys()].sort()).toEqual(
      expect.arrayContaining(["adwords", "calendar.events", "calendar.readonly", "datamanager"]),
    );
  });

  it("no Google scope goes into the code without having a phrase in the policy", () => {
    const without = [...orders.entries()]
      .filter(([scope]) => !(scope in SCOPES_DECLARED))
      .map(([scope, where]) => `${scope} (em ${where[0]})`);
    expect(
      without,
      `Escopo novo do Google sem frase na política de privacidade: ${without.join(", ")}. ` +
        `Acrescente, na seção "Dados do Google" de ${POLICY}, o que esse acesso lê e para quê, ` +
        `e declare o escopo em ESCOPOS_DECLARADOS neste teste.`,
    ).toEqual([]);
  });

  it("each declared scope has its product mentioned in the policy section", () => {
    for (const label of new Set(Object.values(SCOPES_DECLARED))) {
      expect(policy, `a política não cita "${label}"`).toContain(label);
    }
  });

  it("the section carries the Limited Use seal and the path to revoke", () => {
    expect(policy).toContain("The use and transfer of information received from Google APIs follow the Google API Services User Data Policy, including the Limited Use requirements.");
    expect(policy).toContain("myaccount.google.com/permissions");
  });
});
