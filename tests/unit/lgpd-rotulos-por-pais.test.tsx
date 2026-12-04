import type { ReactElement, ReactNode } from "react";
import { render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";


const database = vi.hoisted(() => ({ org: {} as Record<string, unknown> }));

const operator = vi.hoisted(() => ({
  valor: {
    sistema: "Marca da Revenda",
    nome: "Silva & Filhos",
    razaoSocial: "Silva & Filhos ME",
    cnpj: null as string | null,
    dpoEmail: "dpo@sf.test",
    politicaPropria: null as string | null,
    resolvido: true,
    pais: null as string | null,
  },
}));

vi.mock("@sentry/nextjs", () => ({ captureMessage: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/env", () => ({ env: { NEXT_PUBLIC_APP_URL: "https://crm.test" } }));
vi.mock("@/lib/instalacao/config", () => ({ valorDaInstalacao: async () => ({ valor: "" }) }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    const query = (table: string): unknown => {
      const q: unknown = new Proxy(
        {},
        {
          get(_, prop) {
            if (prop === "then")
              return (ok: (v: unknown) => unknown, error: (e: unknown) => unknown) =>
                Promise.resolve({
                  data: table === "organizations" ? [database.org] : [],
                  error: null,
                  count: 0,
                }).then(ok, error);
            if (prop === "maybeSingle" || prop === "single")
              return async () => ({ data: table === "organizations" ? database.org : null, error: null });
            return () => q;
          },
        },
      );
      return q;
    };
    return { from: query, rpc: async () => ({ data: null, error: null }) };
  },
}));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((destination: string) => {
    throw new Error(`NEXT_REDIRECT:${destination}`);
  }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: null } }) } }),
}));

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));
vi.mock("@/lib/i18n/idiomaAnonimo", () => ({ idiomaDoVisitante: async () => "pt-BR" }));
vi.mock("@/lib/legal/operador", () => ({
  resolverOperador: async () => operator.valor,
  nomeDoOperador: () => operator.valor.razaoSocial ?? "the operator of this installation",
}));

import PrivacyPage from "@/app/legal/privacy/page";
import { collectExportData, type ExportPayload } from "@/lib/lgpd/export-collector";
import { LgpdExportPdf } from "@/lib/lgpd/pdf-renderer";
import { Art15Form } from "@/app/app/settings/tenant/_art15";


async function payloadOf(country: string | null): Promise<ExportPayload> {
  database.org = {
    legal_name: "Silva & Filhos ME",
    display_name: "Silva & Filhos",
    dpo_email: "dpo@sf.test",
    country,
    timezone: country === "PT" ? "Europe/Lisbon" : "America/Sao_Paulo",
  };
  return await collectExportData({
    organizationId: "org-1",
    requestId: "r1",
    externalCustomerId: null,
    contactId: null,
  });
}

function texts(inValue: ReactNode): string[] {
  if (inValue === null || inValue === undefined || typeof inValue === "boolean") return [];
  if (typeof inValue === "string") return [inValue];
  if (typeof inValue === "number") return [String(inValue)];
  if (Array.isArray(inValue)) return inValue.flatMap(texts);
  const el = inValue as ReactElement<{ children?: ReactNode }>;
  if (el.props && "children" in el.props) return texts(el.props.children);
  return [];
}


function pdfOf(payload: ExportPayload): string {
  return texts(
    LgpdExportPdf({
      data: { ...payload, generated_at: "2026-10-05T12:34:56.000Z", contact: null },
    }),
  )
    .join(" ")
    .replace(/\s+/g, " ");
}


async function policy(countryLocal: string | null, cnpj: string | null): Promise<string> {
  operator.valor = { ...operator.valor, pais: countryLocal, cnpj };
  const { container } = render(await PrivacyPage());
  return container.textContent ?? "";
}

beforeEach(() => {
  operator.valor = { ...operator.valor, pais: null, cnpj: null };
});

describe("Portugal: the holder and the operator read the terms of the GDPR", () => {
  it("the PDF calls the papers by the name of the GDPR and the citation of the right exercised", async () => {
    const payload = await payloadOf("PT");



    expect(payload.papel_controlador).toBe("Controller");
    expect(payload.papel_encarregado).toBe("Data protection officer");
    expect(payload.lei_rotulo).toBe("Direito exercido");

    const pdf = pdfOf(payload);
    expect(pdf).toContain("Controller: Silva & Filhos ME");
    expect(pdf).toContain("Data Protection Officer (DPO): dpo@sf.test");
    expect(pdf).toContain("Right exercised: RGPD art. 15.º (Regulation (EU) 2016/679)");
    expect(pdf, "o rodapé ainda chama os papéis pela lei brasileira").not.toMatch(
      /Controlador:|Encarregado \(DPO\)/,
    );
  });

  it("the facility's policy cites GDPR and NIPC, without any Brazilian terms", async () => {
    const text = await policy("PT", "509 234 115");

    expect(text).toContain("1. Who is the data controller");
    expect(text).toContain("(NIPC 509 234 115)");
    expect(text).toContain("The GDPR guarantees your right to confirm whether your data is processed, access your data, correct incomplete or outdated data, request anonymization or deletion, know who it was shared with, and revoke consent.");
    expect(text).toContain("To exercise your rights or ask questions about privacy, contact the data protection officer:");
    expect(text, "a política portuguesa ainda fala a língua da LGPD").not.toMatch(
      /LGPD|CNPJ|controlador/i,
    );
  });
});

describe("Brazil: the terms remain those of the LGPD, and the quote is labeled law", () => {
  it("the PDF uses English role labels and identifies the legal right", async () => {
    const payload = await payloadOf(null);



    expect(payload.papel_controlador).toBeUndefined();
    expect(payload.papel_encarregado).toBeUndefined();
    expect(payload.lei_rotulo).toBeUndefined();

    const pdf = pdfOf(payload);
    expect(pdf).toContain("Controller: Silva & Filhos ME");
    expect(pdf).toContain("Data Protection Officer (DPO): dpo@sf.test");
    expect(pdf).toContain("Right exercised: LGPD Art. 18, II (Lei nº 13.709/2018)");
    expect(pdf, "o art. 18 da LGPD é um direito, não uma base legal").not.toContain("Legal basis");
  });

  it("the policy continues as before: controller, CNPJ and LGPD", async () => {
    const text = await policy(null, "12.345.678/0001-90");

    expect(text).toContain("1. Who is the data controller");
    expect(text).toContain("(CNPJ 12.345.678/0001-90)");
    expect(text).toContain("The LGPD guarantees your right to confirm whether your data is processed, access your data, correct incomplete or outdated data, request anonymization or deletion, know who it was shared with, and revoke consent.");
    expect(text).toContain("To exercise your rights or ask questions about privacy, contact the data protection officer:");
  });
});

describe("without DPO, the footer and paragraph card speak the country's PDF language", () => {
  it("Portugal: the footer without DPO does not call the person responsible the controller", async () => {
    const pdf = pdfOf({ ...(await payloadOf("PT")), dpo_email: null });

    expect(pdf).toContain(
      "Data Protection Officer (DPO): not provided by the controller",
    );
    expect(pdf, "o PDF português ainda diz 'controlador' em algum lugar").not.toMatch(/controlador/i);
  });

  it("Brazil: the footer without DPO is the usual text, byte by byte", async () => {
    const pdf = pdfOf({ ...(await payloadOf(null)), dpo_email: null });

    expect(pdf).toContain("Data Protection Officer (DPO): not provided by the controller");
  });

  it("the Settings card cites the phrase that the Portuguese PDF REALLY prints", async () => {
    const pdf = pdfOf({ ...(await payloadOf("PT")), dpo_email: null });
    const { container } = render(
      <Art15Form pais="PT" initial={{ finalidades: "", destinatarios: "", prazo_conservacao: "" }} />,
    );

    const promised = /«([^»]+)»/.exec(container.textContent ?? "")?.[1];
    expect(promised, "o cartão deixou de citar a frase do documento").toBeTruthy();
    expect(pdf, `a tela promete «${promised}», que o PDF não imprime`).toContain(promised!);
    expect(promised).not.toMatch(/controlador/i);
  });
});
