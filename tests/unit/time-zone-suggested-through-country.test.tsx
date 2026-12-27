import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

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
  timezone: "America/Sao_Paulo",
  locale: "en",
  currency: "BRL",
  media_retention_days: 365,
  media_retention_enforced: true,
  dpo_email: null,
  privacy_policy_url: null,
};

beforeAll(() => {


  const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture ??= () => false;
  proto.setPointerCapture ??= () => undefined;
  proto.releasePointerCapture ??= () => undefined;
  proto.scrollIntoView ??= () => undefined;
});
afterEach(cleanup);

function screenLocal(country: string | null) {
  render(
    <IdiomaProvider locale="pt-BR">
      <TenantForm initial={{ ...BASE, country }} />
    </IdiomaProvider>,
  );
}


async function chooseCountry(name: string) {
  const user = userEvent.setup();
  await user.click(screen.getByLabelText("Country"));
  await user.click(await screen.findByRole("option", { name: name }));
  return screen.getByLabelText("Time zone").textContent ?? "";
}

describe("the country selector suggests the time zone of the chosen country", () => {
  it("Portugal suggests Europe/Lisbon", async () => {
    screenLocal(null);

    expect(await chooseCountry("Portugal")).toContain("Europe/Lisbon");
  });

  it("Brazil suggests São Paulo, and Lisbon does not appear", async () => {
    screenLocal("PT");

    const shown = await chooseCountry("Brasil");
    expect(shown).toContain("America/Sao_Paulo");
    expect(shown).not.toContain("Europe/Lisbon");
  });

  it("the suggestion can be rejected: changing the time zone after the country is valid", async () => {
    screenLocal(null);
    await chooseCountry("Portugal");

    const user = userEvent.setup();
    await user.click(screen.getByLabelText("Time zone"));
    await user.click(await screen.findByRole("option", { name: "Europe/Madrid" }));

    const shown = screen.getByLabelText("Time zone").textContent ?? "";
    expect(shown).toContain("Europe/Madrid");
    expect(shown).not.toContain("Europe/Lisbon");
  });
});
