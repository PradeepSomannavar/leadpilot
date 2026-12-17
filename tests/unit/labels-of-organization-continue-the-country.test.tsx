import { readFileSync } from "node:fs";
import { join } from "node:path";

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

function screenLocal(country: string | null, locale: "en" = "en") {
  render(
    <IdiomaProvider locale={locale}>
      <TenantForm initial={{ ...BASE, country }} />
    </IdiomaProvider>,
  );
}

describe("the organization's labels follow the country profile", () => {
  it("Brazil labels 'Social name' and 'CNPJ', and no Portuguese label", () => {
    screenLocal("BR");
    expect(screen.getByLabelText("Legal name")).toBeTruthy();
    expect(screen.getByLabelText("CNPJ")).toBeTruthy();
    expect(screen.queryByLabelText("Corporate name")).toBeNull();
    expect(screen.queryByLabelText("NIPC")).toBeNull();
  });

  it("Portugal labels 'Social denomination' and 'NIPC', and no Brazilian label", () => {
    screenLocal("PT");
    expect(screen.getByLabelText("Corporate name")).toBeTruthy();
    expect(screen.getByLabelText("NIPC")).toBeTruthy();
    expect(screen.queryByLabelText("Legal name")).toBeNull();
    expect(screen.queryByLabelText("CNPJ")).toBeNull();
  });

  it("empty country (the null column) is worth Brazil — the same step as the rest of the profile", () => {
    screenLocal(null);
    expect(screen.getByLabelText("Legal name")).toBeTruthy();
    expect(screen.getByLabelText("CNPJ")).toBeTruthy();
  });

  it("Portuguese corporate labels remain English for an English-only interface", () => {
    screenLocal("PT");
    expect(screen.getByLabelText("Corporate name")).toBeTruthy();
    expect(screen.getByLabelText("NIPC")).toBeTruthy();
  });

  it("the file no longer stores Brazilian literals — the defect was literal", () => {
    const source = readFileSync(
      join(__dirname, "..", "..", "app", "app", "settings", "tenant", "_form.tsx"),
      "utf8",
    );
    expect(source).not.toContain('t("Razão social")');
    expect(source).not.toContain('t("CNPJ")');
    expect(source).toContain("perfil.empresa.rotuloNomeLegal");
    expect(source).toContain("perfil.empresa.rotuloNumero");
  });
});
