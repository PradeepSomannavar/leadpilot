import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { TenantForm } from "@/app/app/settings/tenant/_form";
import { IdiomaProvider } from "@/lib/i18n/LanguageProvider";
import type { TenantInput } from "@/lib/schemas/settings";

vi.mock("@/app/actions/settings/updateTenant", () => ({
  updateTenant: vi.fn(async () => ({ ok: true })),
}));

const BASE: TenantInput = {
  display_name: "Business",
  legal_name: "Empresa Lda",
  cnpj: null,
  timezone: "Europe/Lisbon",
  locale: "en",
  currency: "EUR",
  media_retention_days: 365,
  media_retention_enforced: true,
  dpo_email: null,
  privacy_policy_url: null,
};

function screenLocal(country: string | null, locale: "pt-BR" | "es" = "pt-BR") {
  render(
    <IdiomaProvider locale={locale}>
      <TenantForm initial={{ ...BASE, country }} />
    </IdiomaProvider>,
  );
}

describe("AI review notice in country selector", () => {
  it("Portugal chosen: the warning appears, with AI, the effect on the NIF and the \"as a rule\"", () => {
    screenLocal("PT");
    const notice = screen.getByTestId("aviso-revisao-por-ia");
    expect(notice.getAttribute("role")).toBe("note");
    const text = notice.textContent ?? "";
    expect(text).toContain("The GDPR citation (Article 15 of Regulation (EU) 2016/679) was checked against the official text in an AI-made review, with no lawyer in Portugal. The system's deadlines (7 and 15 business days) are shorter than the legal deadline of one month, and the access report does not yet include all the information required by Article 15. Changing the country changes the rule for the contact's document: from then on, a CPF sent via API, import, or integration is rejected as an invalid NIF. The system does not replace your data protection officer: confirm with them the texts sent to data subjects, especially in marketing campaigns, which in Portugal generally require prior consent (Law 41/2004, art. 13-A).");
    expect(text).toContain("The GDPR citation (Article 15 of Regulation (EU) 2016/679) was checked against the official text in an AI-made review, with no lawyer in Portugal. The system's deadlines (7 and 15 business days) are shorter than the legal deadline of one month, and the access report does not yet include all the information required by Article 15. Changing the country changes the rule for the contact's document: from then on, a CPF sent via API, import, or integration is rejected as an invalid NIF. The system does not replace your data protection officer: confirm with them the texts sent to data subjects, especially in marketing campaigns, which in Portugal generally require prior consent (Law 41/2004, art. 13-A).");
    expect(text).toContain("generally require prior consent (Law 41/2004, art. 13-A)");
  });

  it("Brazil (written or empty): no warning", () => {
    screenLocal("BR");
    expect(screen.queryByTestId("aviso-revisao-por-ia")).toBeNull();
  });

  it("empty country valley Brazil: no warning", () => {
    screenLocal(null);
    expect(screen.queryByTestId("aviso-revisao-por-ia")).toBeNull();
  });

  it("in Spanish the warning is translated", () => {
    screenLocal("PT", "es");
    expect(screen.getByTestId("aviso-revisao-por-ia").textContent).toContain("AI-made review, with no lawyer in Portugal");
  });
});
