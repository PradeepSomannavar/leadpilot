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

const ETAPA: EtapaAberta = {
  id: "et1",
  nome: "Quote sent",
  funil: "Comercial",
  primeira: false,
};

const FORA_DO_CANAL = "OrderCreated" as EventoDaMeta;
/** O evento que o canal repassa — o caso que NÃO pode avisar. */
const NO_CANAL: EventoDaMeta = "InitiateCheckout";

const ID_DO_AVISO = `aviso-evento-fora-do-canal-${ETAPA.id}`;

const regra = (metaEvent: EventoDaMeta, enabled = true): RegraDeConversaoMeta => ({
  id: "r1",
  stageId: ETAPA.id,
  eventName: `MetaEtapa:${ETAPA.id}`,
  metaEvent,
  enabled,
  configuredAt: "2026-01-01T00:00:00Z",
});

function abrir(metaEvent: EventoDaMeta, conexaoDireta: boolean, enabled = true) {
  return render(
    <RegrasDeConversaoMeta
      etapas={[ETAPA]}
      regras={[regra(metaEvent, enabled)]}
      idioma="en"
      conexaoDireta={conexaoDireta}
    />,
  );
}

const aviso = () => screen.queryByTestId(ID_DO_AVISO);

describe("Lead qualificado e Viu o conteúdo saem pelo canal (27/10/2026)", () => {
  it.each(["QualifiedLead", "ViewContent"] as const)(
    "⭐ %s sem conexão direta: escolhido na tela, e nenhum aviso de que não sai",
    (evento) => {
      abrir(evento, false);
      // Não vacuidade: a regra ligada está na tela com o evento escolhido.
      expect(screen.getByLabelText("Event sent to Meta")).toHaveValue(evento);
      expect(aviso(), `avisou que ${evento} não sai pelo canal, e ele sai`).toBeNull();
    },
  );
});

describe("o aviso do evento que não sai pelo canal (#2457)", () => {
  it("fora do vocabulário e sem conexão direta: avisa NO ATO, com a lista do envio", () => {
    abrir(FORA_DO_CANAL, false);

    expect(screen.getByTestId("regras-meta-por-etapa")).toBeInTheDocument();
    expect(screen.getByLabelText("Event sent to Meta")).toBeInTheDocument();

    const caixa = aviso();
    expect(caixa, "o aviso do evento fora do canal não foi desenhado").not.toBeNull();
    expect(caixa).toHaveAttribute("role", "alert");

    const texto = caixa?.textContent ?? "";
    // A frase: o evento não sai pelo canal, escolha um destes, ou configure a
    // conexão direta.
    expect(texto).toContain("This event is not relayed by the conversation channel.");
    expect(texto).toContain("For this stage, pick one of these");
    expect(texto).toContain("Meta direct connection");
    // E a lista é a MESMA que o envio aceita, pelo rótulo que a tela mostra.
    for (const evento of EVENTOS_DE_ETAPA_NO_CANAL) {
      expect(texto).toContain(rotuloDoEventoDaMeta(evento));
    }
    // A compra não é opção de etapa: oferecê-la seria uma saída que não existe.
    expect(texto).not.toContain("Purchase");
  });

  it("o mesmo evento COM conexão direta configurada não avisa — o envio tem para onde sair", () => {
    abrir(FORA_DO_CANAL, true);
    expect(aviso(), "avisou de um evento que a conexão direta atende").toBeNull();
  });

  it("evento do vocabulário do canal não avisa", () => {
    abrir(NO_CANAL, false);
    expect(aviso(), "avisou de um evento que o canal repassa").toBeNull();
  });

  it("regra desligada não avisa — desligada, nada é enviado", () => {
    abrir(FORA_DO_CANAL, false, false);
    expect(aviso()).toBeNull();
  });
});

describe("a decisão é a mesma lista que o envio usa", () => {
  it("⭐ toda opção do seletor sai pelo canal, também sem conexão direta", () => {
    for (const { valor } of EVENTOS_DA_META) {
      expect(eventoDaEtapaTemSaida(valor, false), `o canal repassa ${valor}`).toBe(true);
    }
  });

  it("o nome que o canal não conhece não tem saída sem conexão direta, e tem com ela", () => {
    expect(eventoDaEtapaTemSaida(FORA_DO_CANAL, false)).toBe(false);
    expect(eventoDaEtapaTemSaida(FORA_DO_CANAL, true)).toBe(true);
  });
});
