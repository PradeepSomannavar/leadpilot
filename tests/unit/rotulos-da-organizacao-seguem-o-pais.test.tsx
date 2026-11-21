import { readFileSync } from "node:fs";
import { join } from "node:path";

import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { TenantForm } from "@/app/app/settings/tenant/_form";
import { IdiomaProvider } from "@/lib/i18n/IdiomaProvider";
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

function tela(country: string | null, locale: "en" = "en") {
  render(
    <IdiomaProvider locale={locale}>
      <TenantForm initial={{ ...BASE, country }} />
    </IdiomaProvider>,
  );
}

describe("os rótulos da organização seguem o perfil do país", () => {
  it("Brasil rotula 'Razão social' e 'CNPJ', e nada de rótulo português", () => {
    tela("BR");
    expect(screen.getByLabelText("Legal name")).toBeTruthy();
    expect(screen.getByLabelText("CNPJ")).toBeTruthy();
    expect(screen.queryByLabelText("Corporate name")).toBeNull();
    expect(screen.queryByLabelText("NIPC")).toBeNull();
  });

  it("Portugal rotula 'Denominação social' e 'NIPC', e nada de rótulo brasileiro", () => {
    tela("PT");
    expect(screen.getByLabelText("Corporate name")).toBeTruthy();
    expect(screen.getByLabelText("NIPC")).toBeTruthy();
    expect(screen.queryByLabelText("Legal name")).toBeNull();
    expect(screen.queryByLabelText("CNPJ")).toBeNull();
  });

  it("país vazio (a coluna nula) vale Brasil — o mesmo degrau do resto do perfil", () => {
    tela(null);
    expect(screen.getByLabelText("Legal name")).toBeTruthy();
    expect(screen.getByLabelText("CNPJ")).toBeTruthy();
  });

  it("Portuguese corporate labels remain English for an English-only interface", () => {
    tela("PT");
    expect(screen.getByLabelText("Corporate name")).toBeTruthy();
    expect(screen.getByLabelText("NIPC")).toBeTruthy();
  });

  it("o arquivo não guarda mais os literais brasileiros — o defeito era literal", () => {
    const fonte = readFileSync(
      join(__dirname, "..", "..", "app", "app", "settings", "tenant", "_form.tsx"),
      "utf8",
    );
    expect(fonte).not.toContain('t("Razão social")');
    expect(fonte).not.toContain('t("CNPJ")');
    expect(fonte).toContain("perfil.empresa.rotuloNomeLegal");
    expect(fonte).toContain("perfil.empresa.rotuloNumero");
  });
});
