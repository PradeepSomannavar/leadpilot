import { describe, expect, it, vi } from "vitest";

import { matchesHandoffKeyword, palavrasDePassagem } from "@/lib/agent-engine/agent/agent-config";
import { detectHumanHandoffRequest } from "@/lib/agent-engine/agent/human-handoff";
import { buildNativeMediaParts } from "@/lib/agent-engine/agent/media-parts";
import { loadInboundForJob } from "@/lib/agent-engine/agent/inbound-turn";
import {
  __test_fitToBudget,
  corpoDaMensagem,
  getLeadContext,
  MARCADOR_IMAGEM_NAO_VISTA,
  textoDoClienteNaUltimaMensagem,
} from "@/lib/agent-engine/edge/crm/get-lead-context";

const DESCRIPTION = "tênis vermelho tamanho 42";
const photo = (body: string | null, derivado: string | null = DESCRIPTION) => ({
  type: "image",
  body,
  media_url: "u",
  media_storage_path: "p",
  media_derived_text: derivado,
});

describe("corporalOfMessage — who doesn't see images", () => {
  it("photo ALREADY described: the warning, without the description", () => {
    const bodyLocal = corpoDaMensagem(photo(null), false);
    expect(bodyLocal).toBe(MARCADOR_IMAGEM_NAO_VISTA);
    expect(bodyLocal).not.toContain("tênis");
  });

  it("the caption that the customer typed continues after the warning", () => {
    expect(corpoDaMensagem(photo("quero esse"), false)).toBe(`${MARCADOR_IMAGEM_NAO_VISTA}\nCustomer's caption: quero esse`);
  });

  it("photo without description: warning, never raw [image]", () => {
    expect(corpoDaMensagem(photo(null, null), false)).toBe(MARCADOR_IMAGEM_NAO_VISTA);
  });

  it.each(["audio", "document", "video"])("control: %s does not change with the option", (type) => {
    const m = { ...photo(null), type: type };
    expect(corpoDaMensagem(m, false)).toBe(corpoDaMensagem(m, true));
    expect(corpoDaMensagem(m, false)).toContain(DESCRIPTION);
  });

  it("the photo that WE sent does not become a warning: the caption is ours, never 'the client's'", () => {
    const our = { ...photo("Segue o boleto do pedido 123", null), direction: "outbound" };
    expect(corpoDaMensagem(our, false)).toBe("Segue o boleto do pedido 123");
    expect(corpoDaMensagem({ ...our, direction: "inbound" }, false), "controle: a recebida vira").toContain(
      MARCADOR_IMAGEM_NAO_VISTA,
    );
  });

  it("control: whoever sees images reads the description, as always (and the default is view)", () => {
    expect(corpoDaMensagem(photo(null), true)).toContain(DESCRIPTION);
    expect(corpoDaMensagem(photo(null))).toContain(DESCRIPTION);
  });
});

describe("the warning", () => {
  it("says an image arrived and the agent doesn't know what it shows", () => {
    expect(MARCADOR_IMAGEM_NAO_VISTA).toContain("an image");
    expect(MARCADOR_IMAGEM_NAO_VISTA).toMatch(/ they sent an image and you don't see images, so you don't know what it shows\./);
    expect(MARCADOR_IMAGEM_NAO_VISTA).toContain("NEVER describe or guess its content");
  });

  it("does not promise the customer what no one will do (the same rule as MARCADOR_NAO_LIDA)", () => {
    expect(MARCADOR_IMAGEM_NAO_VISTA.toLowerCase()).not.toMatch(/later|soon|analy[sz]e|i(?:'ll| will) /);
  });

  it("does not trigger the ticket for a person: neither a registered word that looks like a person's request, nor the fixed rule", () => {


    const words = palavrasDePassagem([
      "talk to a human", "atendente", "pessoa real", "atendimento", "agente", "humano", "pessoa", "gerente", "suporte",
    ]);
    expect(matchesHandoffKeyword(MARCADOR_IMAGEM_NAO_VISTA, words)).toBe(false);
    expect(matchesHandoffKeyword(MARCADOR_IMAGEM_NAO_VISTA, palavrasDePassagem(["image"])), "controle").toBe(true);
    expect(detectHumanHandoffRequest(MARCADOR_IMAGEM_NAO_VISTA)).toBe(false);
  });

  it("does not come out as text that the customer typed (media frame)", () => {
    const last = { direction: "inbound" as const, body: MARCADOR_IMAGEM_NAO_VISTA, sent_at: "t" };
    expect(textoDoClienteNaUltimaMensagem([last])).toBe("");
  });
});

describe("the agent's history", () => {
  const base = {
    lead_id: "l1",
    contact: { name: "x", phone: null, email: null, tags: [], is_blocked: false },
    conversation_id: "c1",
    last_human_decision: null,
  };
  const row = {
    direction: "inbound" as const,
    ...photo(null),
    media_mime: "image/jpeg",
    sent_at: new Date("2026-07-22T10:00:00Z"),
    metadata: null,
  };

  it("fitToBudget without vision: the photo becomes the warning", () => {
    expect(__test_fitToBudget(base, [row], 100000, "UTC", false).messages[0]!.body).toBe(MARCADOR_IMAGEM_NAO_VISTA);
    expect(__test_fitToBudget(base, [row], 100000, "UTC").messages[0]!.body).toContain(DESCRIPTION);
  });

  it("fitToBudget without vision: the photo we sent has our caption", () => {
    const our = { ...row, direction: "outbound" as const, body: "Segue o boleto do pedido 123", media_derived_text: null };
    expect(__test_fitToBudget(base, [our], 100000, "UTC", false).messages[0]!.body).toBe("Segue o boleto do pedido 123");
  });

  it("getLeadContext obeys the seeImages knob (the turn and preview path)", async () => {
    const db = {
      query: async (sql: string) => {
        if (sql.includes("from contacts"))
          return {
            rows: [
              {
                name: "Carlos", display_name: null, email: null, phone_number: "+5511900000000", tags: [],
                is_blocked: false, source: "whatsapp", consent: null, is_anonymized: false,
              },
            ],
          };
        if (sql.includes("media_derived_text")) return { rows: [row] };
        return { rows: [] };
      },
    };
    const entry = { tenantId: "org-1", leadId: "contato-1", conversationId: "c1", fuso: "UTC" };
    const without = await getLeadContext(db as never, {} as never, entry, { historyLimit: 20, maxTokens: 100000, verImagens: false });
    const withValue = await getLeadContext(db as never, {} as never, entry, { historyLimit: 20, maxTokens: 100000 });
    if (!without.ok || !withValue.ok) throw new Error("contexto não lido");
    expect(without.context.messages[0]!.body).toBe(MARCADOR_IMAGEM_NAO_VISTA);
    expect(withValue.context.messages[0]!.body, "ausente = vê (follow-up, classificador)").toContain(DESCRIPTION);
  });

  it("the line that the shift responds to (loadInboundForJob) also becomes the warning", async () => {
    const db = { query: async () => ({ rows: [{ ...photo(null), metadata: null }] }) };
    const entry = { tenantId: "org-1", conversationId: "c1", inboundMessageId: "m1" };
    expect((await loadInboundForJob(db as never, entry, false))?.body).toBe(MARCADOR_IMAGEM_NAO_VISTA);
    expect((await loadInboundForJob(db as never, entry))?.body).toContain(DESCRIPTION);
  });
});

describe("the native image (multimodal) also respects the option", () => {
  const admin = {
    storage: {
      from: () => ({
        download: vi.fn(async () => ({ data: new Blob([new Uint8Array([1, 2, 3])]), error: null })),
      }),
    },
  };
  const img = { direction: "inbound" as const, body: "x", sent_at: "t", type: "image", media_storage_path: "o/c/m.jpg", media_mime: "image/jpeg" };
  const pdf = { ...img, type: "document", media_storage_path: "o/c/m.pdf", media_mime: "application/pdf" };

  it("no view: no image goes to model", async () => {
    const parts = await buildNativeMediaParts({
      messages: [img], provider: "anthropic", model: "claude-sonnet-4-6", multimodalInput: true, verImagens: false, admin: admin as never,
    });
    expect(parts).toEqual([]);
  });

  it("control: with vision, the image will", async () => {
    const parts = await buildNativeMediaParts({
      messages: [img], provider: "anthropic", model: "claude-sonnet-4-6", multimodalInput: true, verImagens: true, admin: admin as never,
    });
    expect(parts).toHaveLength(1);
  });

  it("control: PDF does not change with the option", async () => {
    const parts = await buildNativeMediaParts({
      messages: [pdf], provider: "google", model: "gemini-2.5-pro", multimodalInput: true, verImagens: false, admin: admin as never,
    });
    expect(parts[0]).toMatchObject({ mediaType: "application/pdf" });
  });
});
