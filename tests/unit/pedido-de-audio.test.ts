import { describe, expect, it } from "vitest";

import {
  lerPedidoDeAudio,
  textosDoClienteNoHistorico,
  type MensagemDoHistorico,
} from "@/lib/agent-engine/agent/pedido-de-audio";

describe("lerPedidoDeAudio", () => {
  describe("clear audio request", () => {
    it("direct imperative: 'send me an audio'", () => {
      expect(lerPedidoDeAudio("me manda um áudio")).toBe("audio");
    });

    it("I asked politely: 'Can you send it to me via audio?'", () => {
      expect(lerPedidoDeAudio("consegue me mandar por áudio?")).toBe("audio");
    });

    it("stated preference: 'I prefer audio'", () => {
      expect(lerPedidoDeAudio("prefiro áudio")).toBe("audio");
    });

    it("synonym for voice note: 'send me a voice note'", () => {
      expect(lerPedidoDeAudio("me manda uma nota de voz")).toBe("audio");
    });

    it("without accent (as the client types): 'send me an audio'", () => {
      expect(lerPedidoDeAudio("me manda um audio")).toBe("audio");
    });

    it("request in the middle of the shift: 'good afternoon, I would like to hear the answer, is that possible?'", () => {
      expect(lerPedidoDeAudio("boa tarde, queria ouvir a resposta, pode ser?")).toBe("audio");
    });

    it("explanation verb is also requested: 'explain to me via audio'", () => {
      expect(lerPedidoDeAudio("me explica por áudio")).toBe("audio");
    });

    it("gerund of the same request: 'can you answer me by speaking?'", () => {
      expect(lerPedidoDeAudio("consegue me responder falando?")).toBe("audio");
    });
  });

  describe("Who says they can't read", () => {
    it("disability alone is enough: 'I can't read'", () => {
      expect(lerPedidoDeAudio("não consigo ler")).toBe("audio");
    });

    it("disability + request (issue example): 'I can't read, send me audio'", () => {
      expect(lerPedidoDeAudio("não consigo ler, me manda áudio")).toBe("audio");
    });

    it("disability over the MEDIUM, not over a document: 'I can't read the messages'", () => {
      expect(lerPedidoDeAudio("não consigo ler as mensagens")).toBe("audio");
    });

    it("vision limitation: 'I have low vision, I can't see text'", () => {
      expect(lerPedidoDeAudio("tenho baixa visão, não enxergo o texto")).toBe("audio");
    });
  });

  describe("what does NOT count as an order", () => {
    it("inability to access a document (issue example): 'I can't read the bill'", () => {
      expect(lerPedidoDeAudio("não consigo ler o boleto")).toBe("nenhum");
    });

    it("question about the business (issue example): 'do you record audio in your clinic?'", () => {
      expect(lerPedidoDeAudio("grava áudio na sua clínica?")).toBe("nenhum");
    });

    it("audio from ANOTHER person: 'the client sent an audio'", () => {
      expect(lerPedidoDeAudio("o cliente mandou um áudio")).toBe("nenhum");
    });

    it("any subject with the word audio: 'the audio in the video was bad'", () => {
      expect(lerPedidoDeAudio("o áudio do vídeo ficou ruim")).toBe("nenhum");
    });

    it("empty or null text does not create order", () => {
      expect(lerPedidoDeAudio("")).toBe("nenhum");
      expect(lerPedidoDeAudio(null)).toBe("nenhum");
      expect(lerPedidoDeAudio(undefined)).toBe("nenhum");
    });
  });

  describe("who asks to continue in the text (returns to the text)", () => {
    it("'you can write' (the issue example)", () => {
      expect(lerPedidoDeAudio("pode escrever")).toBe("texto");
    });

    it("'I prefer text' (the issue's example)", () => {
      expect(lerPedidoDeAudio("prefiro texto")).toBe("texto");
    });

    it("explicit refusal of audio: 'I don't want audio'", () => {
      expect(lerPedidoDeAudio("não quero áudio")).toBe("texto");
    });

    it("who cannot hear: 'I can't hear, answer me in writing'", () => {
      expect(lerPedidoDeAudio("não consigo ouvir, me responde por escrito")).toBe("texto");
    });

    it("the last instruction of the turn wins: 'I can't read, but I prefer text'", () => {
      expect(lerPedidoDeAudio("não consigo ler, mas prefiro texto")).toBe("texto");
    });
  });

  describe("the sentences measured by the maintainer (12/11)", () => {
    describe("it should become audio and it didn't", () => {
      it("'send a little audio' ⇒ audio (the diminutive is the same request)", () => {
        expect(lerPedidoDeAudio("manda um audiozinho")).toBe("audio");
      });

      it("'talk to me via audio' ⇒ audio (the verb is 'speak', not 'send')", () => {
        expect(lerPedidoDeAudio("fala comigo por áudio")).toBe("audio");
      });

      it("'I'm illiterate' ⇒ audio (the limitation is reading, without the verb 'read')", () => {
        expect(lerPedidoDeAudio("sou analfabeto")).toBe("audio");
      });

      it("'I can't read this small print' ⇒ audio (the object is the size of the letter, not a document)", () => {
        expect(lerPedidoDeAudio("não consigo ler essa letra pequena")).toBe("audio");
      });
    });

    describe("it became audio without asking", () => {
      it("'I'll send you an audio' ⇒ none (the audio is what HE will send)", () => {
        expect(lerPedidoDeAudio("vou te mandar um áudio")).toBe("nenhum");
      });

      it("'can I send an audio?' ⇒ none (asks permission for HIM to send)", () => {
        expect(lerPedidoDeAudio("posso mandar um áudio?")).toBe("nenhum");
      });

      it("'can you hear my audio?' ⇒ none (asks if his audio has arrived)", () => {
        expect(lerPedidoDeAudio("consegue ouvir meu áudio?")).toBe("nenhum");
      });

      it("'I want to make an appointment to hear the results of the exam' ⇒ none (the 'hear' is from the exam)", () => {
        expect(lerPedidoDeAudio("quero marcar consulta pra ouvir o resultado do exame")).toBe("nenhum");
      });
    });

    describe("I should go back to the text and I didn't", () => {
      it("'I can't hear you now, write' ⇒ text (refusal of now + text imperative)", () => {
        expect(lerPedidoDeAudio("não estou conseguindo ouvir agora, escreve")).toBe("texto");
      });
    });
  });

  describe("the entire conversation (#4345)", () => {
    it("Audio request made two messages ago continues to be valid in the current shift", () => {
      const history: MensagemDoHistorico[] = [
        { direction: "inbound", body: "oi, boa tarde" },
        { direction: "inbound", body: "não sei ler, manda áudio" },
        { direction: "outbound", body: "Claro! Te mando por áudio." },
        { direction: "inbound", body: "e quanto custa?" },
      ];
      const texts = textosDoClienteNoHistorico(history, "e quanto custa?");
      expect(texts).toEqual(["oi, boa tarde", "não sei ler, manda áudio", "e quanto custa?"]);
      expect(lerPedidoDeAudio(texts)).toBe("audio");
    });

    it("'I prefer text' AFTER the request drops the request and returns to text", () => {
      const history: MensagemDoHistorico[] = [
        { direction: "inbound", body: "não sei ler, manda áudio" },
        { direction: "outbound", body: "Te mando por áudio." },
        { direction: "inbound", body: "pensando bem, prefiro texto" },
      ];
      expect(lerPedidoDeAudio(textosDoClienteNoHistorico(history, "pensando bem, prefiro texto"))).toBe(
        "texto",
      );
    });

    it("the current shift that is not in the history enters as the most recent", () => {
      const history: MensagemDoHistorico[] = [{ direction: "inbound", body: "não sei ler, manda áudio" }];
      expect(textosDoClienteNoHistorico(history, "e quanto custa?")).toEqual([
        "não sei ler, manda áudio",
        "e quanto custa?",
      ]);
    });

    it("the same message is not counted twice when it is already the last in the history", () => {
      const history: MensagemDoHistorico[] = [{ direction: "inbound", body: "e quanto custa?" }];
      expect(textosDoClienteNoHistorico(history, "e quanto custa?")).toEqual(["e quanto custa?"]);
    });

    it("only the client's messages come in, and the window cuts the oldest ones", () => {
      const history: MensagemDoHistorico[] = [
        { direction: "inbound", body: "primeira" },
        { direction: "outbound", body: "resposta da loja" },
        { direction: "inbound", body: "segunda" },
      ];
      expect(textosDoClienteNoHistorico(history, null, 1)).toEqual(["segunda"]);
    });
  });
});
