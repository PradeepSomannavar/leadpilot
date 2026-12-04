import { describe, expect, it } from "vitest";

import {
  frameMediaBody,
  unframedCustomerUtterance,
  UNSEEN_IMAGE_MARKER,
} from "@/lib/agent-engine/edge/crm/moldura-de-midia";
import { montarBriefingDaPassagem } from "@/lib/escalacao/briefing-da-passagem";

const INSTRUCTION = "NUNCA responda";

describe("unframedCustomerUtterance", () => {
  it("audio: here is the transcription, which is the customer’s speech", () => {
    const body = frameMediaBody("audio", null, "Eu fui eliminado no concurso");
    expect(unframedCustomerUtterance(body)).toBe("[audio] Eu fui eliminado no concurso");
  });

  it("audio with multi-line transcription: nothing is lost", () => {
    const body = frameMediaBody("audio", null, "primeira parte\nsegunda parte");
    expect(unframedCustomerUtterance(body)).toBe("[audio] primeira parte\nsegunda parte");
  });

  it("image: the client's caption is shown, not the description made by the AI", () => {
    const body = frameMediaBody("image", "segue o print", "Captura de tela de um edital com a nota 6,5");
    expect(unframedCustomerUtterance(body)).toBe("[image] segue o print");
  });

  it("document without caption: just the label", () => {
    const body = frameMediaBody("document", null, "Texto extraído do PDF: nome, CPF, endereço");
    expect(unframedCustomerUtterance(body)).toBe("[document]");
  });

  it("frame cut in half by context budget: label, never the instruction", () => {
    const body = frameMediaBody("audio", null, "Eu fui eliminado no concurso");
    const cut = body.slice(0, Math.floor(body.length / 3));
    const speech = unframedCustomerUtterance(cut);
    expect(speech).toBe("[audio]");
    expect(speech).not.toContain(INSTRUCTION);
  });

  it("photo for the agent who doesn't see images: the label is [image], with his caption", () => {

    expect(unframedCustomerUtterance(`${UNSEEN_IMAGE_MARKER}\nCustomer's caption: x`)).toBe("[image] x");
    expect(unframedCustomerUtterance(UNSEEN_IMAGE_MARKER)).toBe("[image]");
  });

  it("text that is not media passes intact, including what talks about media", () => {
    expect(unframedCustomerUtterance("quero falar com uma pessoa")).toBe("quero falar com uma pessoa");
    expect(unframedCustomerUtterance("Content: the audio didn't open")).toBe("Content: the audio didn't open");
  });
});

describe("ticket card with audio as last message", () => {
  const briefing = montarBriefingDaPassagem({
    checkpoint: null,
    pendentesDoCliente: [frameMediaBody("audio", null, "Eu fui eliminado no concurso")],
    motivo: { codigo: "critical_stage", texto: "Triagem concluída" },
  });

  it("'Customer's last words' shows the transcript, without the template instruction", () => {
    expect(briefing.notes).toBe("[audio] Eu fui eliminado no concurso");
  });

  it("the summary that goes to the Center also does not contain the instruction", () => {
    expect(briefing.body).toContain('"[audio] Eu fui eliminado no concurso"');
    expect(briefing.body).not.toContain(INSTRUCTION);
    expect(briefing.body).not.toContain("[Customer media:");
  });
});
