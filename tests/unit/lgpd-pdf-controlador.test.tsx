import { describe, expect, it } from "vitest";
import type { ReactElement, ReactNode } from "react";

import type { ExportPayload } from "@/lib/lgpd/export-collector";
import { LgpdExportPdf } from "@/lib/lgpd/pdf-renderer";

/** Todo texto da árvore, achatado — inclusive o que está dentro de `fixed`. */
function textos(no: ReactNode): string[] {
  if (no === null || no === undefined || typeof no === "boolean") return [];
  if (typeof no === "string") return [no];
  if (typeof no === "number") return [String(no)];
  if (Array.isArray(no)) return no.flatMap(textos);
  const elemento = no as ReactElement<{ children?: ReactNode }>;
  if (elemento.props && "children" in elemento.props) return textos(elemento.props.children);
  return [];
}

function rodape(elemento: ReactElement): string {
  const tudo = textos(elemento).join(" ").replace(/\s+/g, " ");
  const inicio = tudo.indexOf("Controller:");
  expect(inicio, "o rodapé sumiu — o gate não tem o que medir").toBeGreaterThanOrEqual(0);
  return tudo.slice(inicio);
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

describe("rodapé do relatório LGPD", () => {
  it("imprime a RAZÃO SOCIAL do controlador, no rodapé", () => {
    expect(rodape(LgpdExportPdf({ data: payload() }))).toContain(
      "Bem Viver Serviços Médicos LTDA",
    );
  });

  it("NÃO imprime marca nenhuma — nem a do produto, nem a do revendedor", () => {
    const texto = rodape(
      LgpdExportPdf({
        data: payload({
          organization_legal_name: "Bem Viver Serviços Médicos LTDA",
          organization_display_name: "Clínica Bem Viver",
        }),
      }),
    );
    const nomeDoControlador = texto.match(/^Controller: ([^·]+) · Data Access Report/)?.[1]?.trim();

    expect(nomeDoControlador).toBe("Bem Viver Serviços Médicos LTDA");
    expect(texto).not.toMatch(/deskcomm/i);
    // O nome fantasia também não entra: quem responde pelos dados é a pessoa
    // jurídica, e é a razão social que a identifica.
    expect(nomeDoControlador).not.toContain("Clínica Bem Viver");
  });

  it("nomeia o Encarregado da organização", () => {
    const tudo = rodape(LgpdExportPdf({ data: payload() }));

    expect(tudo).toContain("Data Protection Officer (DPO):");
    expect(tudo).toContain("encarregado@bemviver.com.br");
    // O texto anterior era "DPO: contato via canal oficial do controlador" — um
    // não-resposta num campo cuja função é dizer a quem o titular reclama.
    expect(tudo).not.toContain("contato via canal oficial");
  });

  it("sem DPO na organização e sem o do ambiente, DIZ que não foi informado", () => {
    const tudo = rodape(LgpdExportPdf({ data: payload({ dpo_email: null }) }));

    expect(tudo).toContain("not provided by the controller");
  });

  it("a organização aparece pelo NOME, e o uuid vira 'ID interno'", () => {
    const tudo = textos(LgpdExportPdf({ data: payload() })).join(" ");

    expect(tudo).toContain("Internal ID:");
    // O uuid continua no documento (o suporte pede por ele), mas deixou de ser
    // a resposta à pergunta "de quem são estes dados?".
    expect(tudo).toContain("8c1d4e20-0000-4000-8000-000000000002");
    expect(tudo).toContain("Bem Viver Serviços Médicos LTDA");
  });

  it("controlador ilegível não vira nome inventado — sai o traço de campo ausente", () => {
    const tudo = rodape(LgpdExportPdf({ data: payload({ organization_legal_name: "" }) }));

    expect(tudo).toContain("Controller: —");
    expect(tudo).not.toMatch(/deskcomm/i);
  });
});
