import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { SiteAudit } from "./AuditoriaDoSite";
import type { CampaignOffer } from "@/lib/prospecting/schema";
import { NO_WEBSITE_DETAILS, THREE_OFFER_DETAILS } from "../../tests/support/prospeccao-ofertas-fixture";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));

function show(offers: CampaignOffer[]) {
  return render(<SiteAudit
    site={{ classe: "agregador", problemas: [], checklist: { tem: [], falta: [] } }}
    nota={null} numAvaliacoes={null} temInstagram={false} ofertas={offers}
    nicho="Clínicas" status="sent"
  />);
}

describe("Offer complement in the real audit component", () => {
  it("Three offers show both automations beside the website", () => {
    show(["site", "automacao_crm", "automacao_n8n"]);
    expect(screen.getByText(THREE_OFFER_DETAILS, { exact: true })).toBeVisible();
    for (const label of screen.getAllByText("Social media only", { exact: true })) expect(label).toBeVisible();
  });

  it("Website only preserves the scenario without an automation complement", () => {
    show(["site"]);
    for (const labelLocal of screen.getAllByText("Social media only", { exact: true })) expect(labelLocal).toBeVisible();
    expect(screen.queryByText(/sem trocar ninguém da equipe/)).toBeNull();
  });

  it("Both automations without a website show the new wording without a website prefix", () => {
    show(["automacao_crm", "automacao_n8n"]);
    const phrase = screen.getByText(NO_WEBSITE_DETAILS, { exact: true });
    expect(phrase).toBeVisible();
    expect(phrase).not.toHaveTextContent(/site/i);
    for (const labelLocal2 of screen.getAllByText("Social media only", { exact: true })) expect(labelLocal2).toBeVisible();
  });
});
