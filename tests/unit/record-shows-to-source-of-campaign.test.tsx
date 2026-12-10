import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { ContactDetailClient } from "@/app/app/contacts/[id]/_client";
import type { Contact } from "@/lib/types/contacts";

const ORG = { orgId: "org-1", name: "Store", role: "admin", cliente_pela_agenda: false };
const USER = { id: "u-1", is_platform_admin: false, support: null };

vi.mock("@/hooks/auth/AuthProvider", () => ({
  useActiveOrg: () => ORG,
  useAuth: () => ({ user: USER, activeOrg: ORG }),
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/hooks/contacts/useContact", () => ({
  useContact: () => ({
    isLoading: false,
    isError: false,
    data: { data: contact },
    refetch: vi.fn(),
  }),
}));
vi.mock("@/hooks/pipelines/useDefaultPipeline", () => ({
  useDefaultPipeline: () => ({ data: null }),
}));
vi.mock("@/components/contacts/TimelineView", () => ({ TimelineView: () => null }));
vi.mock("@/components/contacts/EditContactDialog", () => ({ EditContactDialog: () => null }));
vi.mock("@/components/contacts/AnonymizeDialog", () => ({ AnonymizeDialog: () => null }));
vi.mock("@/components/contacts/DataProposals", () => ({ DataProposals: () => null }));
vi.mock("@/components/kanban/ConversationInDossier", () => ({ DossierConversation: () => null }));
vi.mock("@/components/voice/DialButton", () => ({ DialButton: () => null }));

const BASE = {
  id: "c-1",
  organization_id: "org-1",
  name: "Joana Prado",
  display_name: "Joana",
  email: null,
  email_normalized: null,
  phone_number: null,
  cpf_available: false,
  birthdate: null,
  is_blocked: false,
  is_personal: false,
  blocked_reason: null,
  is_anonymized: false,
  anonymized_at: null,
  is_merged_into: null,
  merged_at: null,
  consent: {},
  tags: [],
  source: "whatsapp",
  source_metadata: {},
  custom_fields: {},
  created_at: "2026-01-01T10:00:00.000Z",
  updated_at: "2026-01-01T10:00:00.000Z",
  last_activity_at: null,
  first_service_at: null,
  ai_opt_out: false,
} satisfies Contact;

let contact: Contact = BASE;

const PHRASE = "The platform doesn't report the placement of each ad click.";

function openRecord(sourceMetadata: Record<string, unknown>, source = BASE.source) {
  contact = { ...BASE, source, source_metadata: sourceMetadata };
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const withQuery = (ui: ReactNode) => <QueryClientProvider client={qc}>{ui}</QueryClientProvider>;
  render(withQuery(<ContactDetailClient contactId="c-1" />));


  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Joana");
}


function functionvalueOfnativecode(label: string): string | null {
  const dt = screen.queryByText(label, { selector: "dt" });
  return dt?.nextElementSibling?.textContent ?? null;
}

describe("the contact form shows the origin of the campaign", () => {
  it("Google Ads: Shows explicit IDs next to names and the ad keyword", () => {
    openRecord({
      ad_platform: "google_ads",
      utm_source: "google",
      utm_campaign: "Campanha de pesquisa",
      google_campaign_id: "301",
      google_adgroup_id: "502",
      adset_name: "Grupo antigo de outra plataforma",
      ad_name: "Criativo antigo de outra plataforma",
      utm_content: "Anúncio A",
      google_ad_id: "704",
      utm_term: "exemplo",
      google_customer_id: "1234567890",
    }, "google_ads");
    expect(functionvalueOfnativecode("Source")).toBe("google_ads");
    expect(functionvalueOfnativecode("Campaign")).toBe("Campanha de pesquisa (301)");
    expect(functionvalueOfnativecode("Ad group")).toBe("502");
    expect(functionvalueOfnativecode("Ad")).toBe("Anúncio A (704)");
    expect(functionvalueOfnativecode("Keyword")).toBe("exemplo");
    expect(functionvalueOfnativecode("Google Ads account")).toBe("1234567890");
  });

  it("website link: origin is the source of the campaign, and the four levels appear", () => {
    openRecord(
      {
        ad_platform: "site",
        origem: "site",
        utm_source: "instagram",
        utm_campaign: "black-friday",
        utm_adset: "publico-quente",
        utm_ad: "video-01",
        utm_placement: "stories",
      },
      "site",
    );

    expect(functionvalueOfnativecode("Source")).toBe("instagram");
    expect(functionvalueOfnativecode("Campaign")).toBe("black-friday");
    expect(functionvalueOfnativecode("Ad set")).toBe("publico-quente");
    expect(functionvalueOfnativecode("Ad")).toBe("video-01");
    expect(functionvalueOfnativecode("Placement")).toBe("stories");
    expect(screen.queryByText(PHRASE)).toBeNull();
  });

  it("click on an ad without placement: the form says that the platform does not inform", () => {
    openRecord({ ad_platform: "meta_ads", ad_title: "Promoção de verão" }, "meta_ads");

    expect(functionvalueOfnativecode("Ad")).toBe("Promoção de verão");
    expect(screen.getByText(PHRASE)).toBeInTheDocument();
  });

  it("contact that did not come from a campaign: the `source` column, and no empty levels", () => {
    openRecord({});

    expect(functionvalueOfnativecode("Source")).toBe("whatsapp");
    for (const level of ["Campaign", "Ad set", "Ad", "Placement"]) {
      expect(functionvalueOfnativecode(level), level).toBeNull();
    }
    expect(screen.queryByText(PHRASE)).toBeNull();
  });

  const NOTICE = "Likely: inferred from the click time. The message arrived without the link's code.";

  it("origin deduced by the time of the click: the form warns that it is a deduction", () => {
    openRecord(
      {
        ad_platform: "site",
        utm_source: "site",
        utm_campaign: "Landing · Verão",
        origem_inferida_por: "horario",
      },
      "site",
    );
    expect(screen.getByText(NOTICE)).toBeInTheDocument();
    expect(functionvalueOfnativecode("Campaign")).toBe("Landing · Verão");
  });

  it("the same origin coming from the code does not get the warning", () => {
    openRecord({ ad_platform: "site", utm_source: "site", utm_campaign: "Landing · Verão" }, "site");
    expect(functionvalueOfnativecode("Campaign")).toBe("Landing · Verão");
    expect(screen.queryByText(NOTICE)).toBeNull();
  });
});
