import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), replace: vi.fn(), push: vi.fn() }),
}));
vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), message: vi.fn() }),
}));
vi.mock("@/app/actions/settings/salvarRegrasDeConversaoMeta", () => ({
  salvarRegrasDeConversaoMeta: vi.fn(),
}));

import { RegrasDeConversaoMeta } from "@/app/app/settings/conversoes/_regrasMeta";
import type { EtapaAberta } from "@/app/app/settings/conversoes/_regrasGoogle";
import {
  EVENTOS_DA_META,
  EVENTOS_DE_ETAPA_NO_CANAL,
  eventoDaEtapaTemSaida,
  rotuloDoEventoDaMeta,
  type EventoDaMeta,
  type RegraDeConversaoMeta,
} from "@/lib/conversoes/regras-meta";

const STAGE: EtapaAberta = {
  id: "et1",
  nome: "Quote sent",
  funil: "Comercial",
  primeira: false,
};

const OUT_CHANNEL = "OrderCreated" as EventoDaMeta;

const IN_CHANNEL: EventoDaMeta = "InitiateCheckout";

const ID_DO_NOTICE = `aviso-evento-fora-do-canal-${STAGE.id}`;

const rule = (goalEvent: EventoDaMeta, enabled = true): RegraDeConversaoMeta => ({
  id: "r1",
  stageId: STAGE.id,
  eventName: `MetaEtapa:${STAGE.id}`,
  metaEvent: goalEvent,
  enabled,
  configuredAt: "2026-01-01T00:00:00Z",
});

function open(goalEvent: EventoDaMeta, connectionDirect: boolean, enabled = true) {
  return render(
    <RegrasDeConversaoMeta
      etapas={[STAGE]}
      regras={[rule(goalEvent, enabled)]}
      idioma="en"
      conexaoDireta={connectionDirect}
    />,
  );
}

const notice = () => screen.queryByTestId(ID_DO_NOTICE);

describe("Qualified lead and saw the content come out through the channel (10/27/2026)", () => {
  it.each(["QualifiedLead", "ViewContent"] as const)(
    "⭐ %s without direct connection: chosen on the screen, and no warning that it does not go out",
    (event) => {
      open(event, false);

      expect(screen.getByLabelText("Event sent to Meta")).toHaveValue(event);
      expect(notice(), `avisou que ${event} não sai pelo canal, e ele sai`).toBeNull();
    },
  );
});

describe("the event warning that does not go out through the channel (#2457)", () => {
  it("out of vocabulary and without direct connection: notify IMMEDIATELY, with the shipping list", () => {
    open(OUT_CHANNEL, false);

    expect(screen.getByTestId("regras-meta-por-etapa")).toBeInTheDocument();
    expect(screen.getByLabelText("Event sent to Meta")).toBeInTheDocument();

    const box = notice();
    expect(box, "o aviso do evento fora do canal não foi desenhado").not.toBeNull();
    expect(box).toHaveAttribute("role", "alert");

    const text = box?.textContent ?? "";


    expect(text).toContain("This event is not relayed by the conversation channel.");
    expect(text).toContain("For this stage, pick one of these");
    expect(text).toContain("Meta direct connection");

    for (const event of EVENTOS_DE_ETAPA_NO_CANAL) {
      expect(text).toContain(rotuloDoEventoDaMeta(event));
    }

    expect(text).not.toContain("Purchase");
  });

  it("the same event WITH configured direct connection does not warn - the sending has somewhere to go", () => {
    open(OUT_CHANNEL, true);
    expect(notice(), "avisou de um evento que a conexão direta atende").toBeNull();
  });

  it("channel vocabulary event does not notify", () => {
    open(IN_CHANNEL, false);
    expect(notice(), "avisou de um evento que o canal repassa").toBeNull();
  });

  it("rule off does not warn — off, nothing is sent", () => {
    open(OUT_CHANNEL, false, false);
    expect(notice()).toBeNull();
  });
});

describe("the decision is the same list that shipping uses", () => {
  it("⭐ every selector option goes through the channel, also without direct connection", () => {
    for (const { valor: value } of EVENTOS_DA_META) {
      expect(eventoDaEtapaTemSaida(value, false), `o canal repassa ${value}`).toBe(true);
    }
  });

  it("the name that the channel does not know has no way out without a direct connection, and it has", () => {
    expect(eventoDaEtapaTemSaida(OUT_CHANNEL, false)).toBe(false);
    expect(eventoDaEtapaTemSaida(OUT_CHANNEL, true)).toBe(true);
  });
});
