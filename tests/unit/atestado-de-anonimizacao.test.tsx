import type { ReactElement, ReactNode } from "react";
import { describe, expect, it } from "vitest";

import {
  VERSAO_DO_ATESTADO,
  codigoCurto,
  codigoDeAutenticidade,
  evidenciaDoPedido,
  linhaCanonica,
  textoDaDeclaracao,
  type DadosDoAtestado,
} from "@/lib/lgpd/atestado-de-anonimizacao";
import { AtestadoDeAnonimizacaoPdf } from "@/lib/lgpd/atestado-renderer";

function texts(inValue: ReactNode): string[] {
  if (inValue === null || inValue === undefined || typeof inValue === "boolean") return [];
  if (typeof inValue === "string") return [inValue];
  if (typeof inValue === "number") return [String(inValue)];
  if (Array.isArray(inValue)) return inValue.flatMap(texts);
  const el = inValue as ReactElement<{ children?: ReactNode }>;
  if (el.props && "children" in el.props) return texts(el.props.children);
  return [];
}

const PII_OF_TITULAR = [
  "Maria Souza",
  "m***@exemplo.com",
  "maria@exemplo.com",
  "(**) ****-1234",
  "(**) ****-7777",
  "***.***.***-45",
  "529.982.247-25",
] as const;

function date(over: Partial<DadosDoAtestado> = {}): DadosDoAtestado {
  return {
    request_id: "11111111-2222-3333-4444-555555555555",
    organization_id: "org-1",
    organization_name: "Loja Exemplo LTDA",
    organization_document: "12.345.678/0001-90",
    organization_email: "dpo@loja.exemplo",
    evidencia: {
      executor: { user_id: "u1", nome: "Ana Lima", email: "ana@loja.exemplo", papel: "administrador" },
      ip: "203.0.113.7",
      em: "2026-10-22T15:04:05.000Z",
      origem: "aprovacao_manual",
    },
    escopo: "contact",
    fuso: "America/Sao_Paulo",
    ...over,
  };
}


function role(
  d: DadosDoAtestado,
  code = "A1B2-C3D4-E5F6-7890",
  algoritmo: "hmac-sha256" | "sha256" = "hmac-sha256",
): string {
  return texts(AtestadoDeAnonimizacaoPdf({ dados: d, codigo: code, algoritmo })).join(" ").replace(/\s+/g, " ");
}

describe("the paper states what the claim needs to prove", () => {
  it("identifies the controller, the applicant BY PROTOCOL, the dated act and the code", () => {
    const p = role(date());

    expect(p).toContain("Personal Data Anonymization Certificate");


    expect(p).toContain("Loja Exemplo LTDA");
    expect(p).toContain("12.345.678/0001-90");
    expect(p).toContain("dpo@loja.exemplo");
    expect(p).toContain("11111111-2222-3333-4444-555555555555");
    expect(p).toMatch(/Protocolo #11111111/);
    expect(p).toContain("The requester is identified only by the request's reference number:");

    expect(p).toContain("10/22/2026, 12:04:05 (America/Sao_Paulo)");
    expect(p).toContain("Ana Lima");
    expect(p).toContain("203.0.113.7");
    expect(p).toContain("approval on the dashboard");

    expect(p).toContain("A1B2-C3D4-E5F6-7890");
    expect(p).toContain(VERSAO_DO_ATESTADO);
  });

  it("the date and time appear in the ORGANIZATION’s time zone — in the field and in the declaration", () => {
    const d = date({ fuso: "Europe/Lisbon" });
    const p = role(d);
    const declaration = textoDaDeclaracao(d);

    expect(p).toContain("10/22/2026, 16:04:05 (Europe/Lisbon)");
    expect(declaration).toContain("on 10/22/2026, 16:04:05 (Europe/Lisbon)");
    for (const impresso of [p, declaration]) {
      expect(impresso, "o papel voltou a imprimir o ISO em UTC").not.toContain("2026-10-22T15:04:05");
      expect(impresso).not.toMatch(/\d{2}:\d{2}:\d{2}(\.\d+)?Z/);
    }

    expect(linhaCanonica(d)).toContain("2026-10-22T15:04:05.000Z");
  });

  it("Invalid zone in the registration drops to UTC — and it says UTC, not the name of the zone", () => {
    const p = role(date({ fuso: "Marte/Olympus" }));
    expect(p).toContain("10/22/2026, 15:04:05 (UTC)");
    expect(p).not.toContain("Marte/Olympus");
  });

  it("DOES NOT print the name, document or contact details of the holder — not even masked people (item 1 of the CR)", () => {
    const p = role(date());

    for (const prohibited of PII_OF_TITULAR) {
      expect(p, `o papel voltou a imprimir ${JSON.stringify(prohibited)}`).not.toContain(prohibited);
    }


    expect(p, "o papel imprime CPF mascarado").not.toMatch(/\*{3}\.\*{3}\.\*{3}-\d{2}/);
    expect(p, "o papel imprime telefone mascarado").not.toMatch(/\*{4}-\d{4}/);
    expect(p, "o papel imprime e-mail mascarado").not.toMatch(/\*{3}@/);
  });

  it("DOES NOT cite any law — not even the right of access (item 2 of the CR)", () => {
    const d = date();
    const p = role(d);
    const declaration = textoDaDeclaracao(d);

    for (const text of [p, declaration]) {
      expect(text).not.toMatch(/LGPD|RGPD|GDPR/);
      expect(text).not.toMatch(/art\.|artigo|Art\./i);
      expect(text).not.toMatch(/Lei n/i);
    }


    expect(p).not.toContain("not declared (country without a reviewed citation)");
    expect(p).not.toContain("Legal basis");
  });

  it("the statement is of FACT — no article, and the bond is the protocol", () => {
    const t = textoDaDeclaracao(date());
    expect(t).toContain("11111111-2222-3333-4444-555555555555");
    expect(t).toContain("were ANONYMIZED in this organization's systems,");
    expect(t).toContain("203.0.113.7");
    expect(t).toContain("This document doesn't reproduce the data subject's name, document or contact — the link to the request is the reference number above.");
    expect(t).not.toContain("Maria Souza");
    expect(t).not.toMatch(/art\.|artigo|LGPD|RGPD|Lei n/i);
  });

  it("automatic execution: paper does NOT invent responsible", () => {
    const automatic = evidenciaDoPedido(undefined, "2026-10-22T15:04:05.000Z");
    expect(automatic.origem).toBe("automatica");
    expect(automatic.executor).toBeNull();

    const p = role(date({ evidencia: automatic }));
    expect(p).toContain("automatic system execution");
    expect(p).toContain("without a human act (automatic execution)");
    expect(p).not.toContain("Ana Lima");
  });

  it("Keyless installation displays INTEGRITY, not authenticity", () => {
    const p = role(date(), "A1B2-C3D4-E5F6-7890", "sha256");
    expect(p).toContain("Integrity code (SHA-256 — installation without a signing key)");
    expect(p).toContain("the code proves the declared fields weren't edited, but doesn't prove the document's origin.");
    expect(p).not.toContain("Código de autenticidade");
  });

  it("Whole-store scope changes the phrase of the role — and the incumbent's scope", () => {
    expect(role(date({ escopo: "tenant" }))).toContain("organization's complete base");
    expect(role(date())).toContain("data subject's data");
  });
});

describe("the authenticity code ties the document to the installation", () => {
  it("is deterministic and changes if ONE field changes", () => {
    const a = codigoDeAutenticidade(date(), "chave-de-assinatura-longa");
    const b = codigoDeAutenticidade(date(), "chave-de-assinatura-longa");
    const changed = codigoDeAutenticidade(
      date({ organization_name: "Loja Exemplo LTDA ME" }),
      "chave-de-assinatura-longa",
    );

    expect(a.codigo).toBe(b.codigo);
    expect(a.algoritmo).toBe("hmac-sha256");
    expect(a.codigo).toMatch(/^[0-9a-f]{64}$/);
    expect(changed.codigo).not.toBe(a.codigo);
  });

  it("keyless installation degrades to SHA-256 — and says it has degraded", () => {
    for (const key of [null, "", "curta"]) {
      const r = codigoDeAutenticidade(date(), key);
      expect(r.algoritmo).toBe("sha256");
      expect(r.codigo).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it("the canonical line does NOT carry the identity of the holder (item 1 of the CR)", () => {
    const row = linhaCanonica(date());

    for (const prohibited of PII_OF_TITULAR) {
      expect(row, `a linha canônica voltou a assinar ${JSON.stringify(prohibited)}`).not.toContain(prohibited);
    }


    expect(row).toContain("11111111-2222-3333-4444-555555555555");
    expect(row).toContain("Loja Exemplo LTDA");
    expect(row).toContain("Ana Lima");
    expect(row.split("|")).toHaveLength(12);
  });

  it("the canonical line marks the missing with `-`: missing and empty do not generate the same code", () => {
    const complete = linhaCanonica(date());
    const withoutEmail = linhaCanonica(
      date({
        evidencia: {
          ...date().evidencia,
          executor: { user_id: null, nome: "Ana Lima", email: null, papel: "administrador" },
        },
      }),
    );
    const emailEmpty = linhaCanonica(
      date({
        evidencia: {
          ...date().evidencia,
          executor: { user_id: null, nome: "Ana Lima", email: "", papel: "administrador" },
        },
      }),
    );

    expect(complete.split("|")[0]).toBe(VERSAO_DO_ATESTADO);
    expect(withoutEmail.split("|")).toContain("-");
    expect(emailEmpty).not.toBe(withoutEmail);
  });

  it("the citable code is the 16 hex cut into four blocks", () => {
    expect(codigoCurto("a1b2c3d4e5f6789012345678abcdef01")).toBe("A1B2-C3D4-E5F6-7890");
  });
});

describe("the evidence comes from what the request held — nothing is guessed", () => {
  it("evidence of human act: who, from where, when", () => {
    const e = evidenciaDoPedido(
      {
        origem: "aprovacao_manual",
        executor: { user_id: "u9", nome: "Ana Lima", email: "ana@loja", papel: "owner" },
        ip: "198.51.100.9",
        user_agent: "Firefox",
        em: "2026-10-22T12:00:00.000Z",
      },
      "2026-10-22T13:00:00.000Z",
    );



    expect(e).toEqual({
      executor: { user_id: "u9", nome: "Ana Lima", email: "ana@loja", papel: "owner" },
      ip: "198.51.100.9",
      em: "2026-10-22T12:00:00.000Z",
      origem: "aprovacao_manual",
    });
  });

  it("Tampered JSONB does not become a line in the document", () => {
    for (const adulterada of [
      { origem: "aprovacao_manual", executor: { nome: "" } },
      { origem: "aprovacao_manual", executor: { nome: 42 } },
      { origem: "aprovacao_manual" },
      "texto solto",
      7,
      null,
    ]) {
      const e = evidenciaDoPedido(adulterada, "2026-10-22T13:00:00.000Z");
      expect(e.origem, `aceitou evidência inválida: ${JSON.stringify(adulterada)}`).toBe("automatica");
      expect(e.em).toBe("2026-10-22T13:00:00.000Z");
    }
  });
});
