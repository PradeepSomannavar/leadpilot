import { describe, expect, it } from "vitest";
import type { ReactElement, ReactNode } from "react";

import type { ExportPayload } from "@/lib/lgpd/export-collector";
import { LgpdExportPdf } from "@/lib/lgpd/pdf-renderer";


function texts(inValue: ReactNode): string[] {
  if (inValue === null || inValue === undefined || typeof inValue === "boolean") return [];
  if (typeof inValue === "string") return [inValue];
  if (typeof inValue === "number") return [String(inValue)];
  if (Array.isArray(inValue)) return inValue.flatMap(texts);
  const element = inValue as ReactElement<{ children?: ReactNode }>;
  if (element.props && "children" in element.props) return texts(element.props.children);
  return [];
}

function footer(element: ReactElement): string {
  const everything = texts(element).join(" ").replace(/\s+/g, " ");
  const start = everything.indexOf("Controller:");
  expect(start, "o rodapé sumiu — o gate não tem o que medir").toBeGreaterThanOrEqual(0);
  return everything.slice(start);
}

function payload(patch: Partial<ExportPayload> = {}): ExportPayload {
  return {
    request_id: "3f2a9c10-0000-4000-8000-000000000001",
    organization_id: "8c1d4e20-0000-4000-8000-000000000002",
    organization_legal_name: "Bem Viver Serviços Médicos LTDA",
    organization_display_name: "Clínica Bem Viver",
    lei_citada: "LGPD Art. 18, II (Lei nº 13.709/2018)",
    documento_rotulo: "CPF",
    dpo_email: "encarregado@bemviver.com.br",
    generated_at: "2026-08-13T12:00:00.000Z",
    no_local_footprint: true,
    contact: null,
    consents: [],
    conversations: [],
    messages_count_total: 0,
    messages_recent: [],
    leads: [],
    lead_field_proposals: [],
    honorarios_contratos: [],
    honorarios_parcelas: [],
    orders: [],
    activities: [],
    appointments: [],
    sales: [],
    proposals: [],
    tasks: [],
    webhook_captures: [],
    audit_log_extract: [],
    meeting_deliveries: [],
    voice_calls: [],
    prospecting_candidates: [],
    cases: [],
    case_events: [],
    case_chat_messages: [],
    checkpoints: [],
    passagens: [],
    avisos_de_caso: [],
    demandas: [],
    campaign_recipients: [],
    campaign_suppressions: [],
    channel_session_groups: [],
    group_messages_authored: [],
  appointment_notices: [],
    ...patch,
  };
}

describe("LGPD report footer", () => {
  it("prints the controller's CORPORATE NAME in the footer", () => {
    expect(footer(LgpdExportPdf({ data: payload() }))).toContain(
      "Bem Viver Serviços Médicos LTDA",
    );
  });

  it("DOES NOT print any brand — neither the product’s nor the reseller’s", () => {
    const text = footer(
      LgpdExportPdf({
        data: payload({
          organization_legal_name: "Bem Viver Serviços Médicos LTDA",
          organization_display_name: "Clínica Bem Viver",
        }),
      }),
    );
    const nameController = text.match(/^Controller: ([^·]+) · Data Access Report/)?.[1]?.trim();

    expect(nameController).toBe("Bem Viver Serviços Médicos LTDA");
    expect(text).not.toMatch(/deskcomm/i);


    expect(nameController).not.toContain("Clínica Bem Viver");
  });

  it("appoints the person in charge of the organization", () => {
    const everything = footer(LgpdExportPdf({ data: payload() }));

    expect(everything).toContain("Data Protection Officer (DPO):");
    expect(everything).toContain("encarregado@bemviver.com.br");


    expect(everything).not.toContain("contato via canal oficial");
  });

  it("without DPO in the organization and without one in the environment, SAYS he was not informed", () => {
    const everything = footer(LgpdExportPdf({ data: payload({ dpo_email: null }) }));

    expect(everything).toContain("not provided by the controller");
  });

  it("the organization appears by NAME, and the uuid becomes 'internal ID'", () => {
    const everything = texts(LgpdExportPdf({ data: payload() })).join(" ");

    expect(everything).toContain("Internal ID:");


    expect(everything).toContain("8c1d4e20-0000-4000-8000-000000000002");
    expect(everything).toContain("Bem Viver Serviços Médicos LTDA");
  });

  it("illegible controller does not become an invented name — the missing field line appears", () => {
    const everything = footer(LgpdExportPdf({ data: payload({ organization_legal_name: "" }) }));

    expect(everything).toContain("Controller: —");
    expect(everything).not.toMatch(/deskcomm/i);
  });
});
