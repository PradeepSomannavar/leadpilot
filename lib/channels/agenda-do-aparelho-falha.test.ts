// @vitest-environment node
import { describe, expect, it } from "vitest";

import {
  classificarFalhaDaAgenda,
  FalhaDaAgendaDoAparelho,
  type MotivoDaFalhaDaAgenda,
} from "./agenda-do-aparelho-falha";

function reason(cause: string): MotivoDaFalhaDaAgenda {
  return classificarFalhaDaAgenda(new Error(cause)).motivo;
}

describe("Classify address-book failure", () => {
  it("400 from contacts/all means disabled session storage, not a disconnected number", () => {
    expect(reason("waha_contacts_all_400")).toBe("acervo_desligado");
  });

  it("401 and 403 mean session rejection, not disabled archive", () => {
    expect(reason("waha_contacts_all_401")).toBe("sessao_recusada");
    expect(reason("waha_contacts_all_403")).toBe("sessao_recusada");
  });

  it("5xx means channel server failure", () => {
    expect(reason("waha_contacts_all_500")).toBe("servidor");
    expect(reason("waha_contacts_all_503")).toBe("servidor");
  });

  it("Timeout and network errors mean no response — the only case warranting that wording", () => {
    expect(reason("waha_timeout: o WAHA não respondeu em 8000ms (/api/contacts/all)")).toBe(
      "sem_resposta",
    );
    expect(reason("fetch failed")).toBe("sem_resposta");
    expect(reason("connect ECONNREFUSED 10.0.0.2:3000")).toBe("sem_resposta");
  });

  it("Unknown failures get no invented cause", () => {
    expect(reason("waha_not_configured")).toBe("indisponivel");
    expect(reason("falha_do_transporte_503: corpo do provedor")).toBe("indisponivel");
  });

  it("Preserves the technical cause without classifying twice", () => {
    const failure = classificarFalhaDaAgenda(new Error("waha_contacts_all_400"));
    expect(failure).toBeInstanceOf(FalhaDaAgendaDoAparelho);
    expect(failure.causa).toBe("waha_contacts_all_400");
    expect(classificarFalhaDaAgenda(failure)).toBe(failure);
  });
});
