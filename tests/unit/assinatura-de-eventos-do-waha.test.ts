import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const COMPOSES = ["docker-compose.prod.yml", "docker-compose.yml", "docker-compose.local.yml"];

/** A lista de eventos do `WHATSAPP_HOOK_EVENTS` de um compose, em ordem. */
function eventosDe(arquivo: string): string[] {
  const linha =
    readFileSync(arquivo, "utf8")
      .split("\n")
      .find((l) => l.includes("WHATSAPP_HOOK_EVENTS")) ?? "";
  return (linha.split('"')[1] ?? "").split(",").map((e) => e.trim()).filter(Boolean);
}

describe("a assinatura de eventos do canal por QR", () => {
  for (const arquivo of COMPOSES) {
    const linha =
      readFileSync(arquivo, "utf8")
        .split("\n")
        .find((l) => l.includes("WHATSAPP_HOOK_EVENTS")) ?? "";

    it(`${arquivo}: assina \`message.any\``, () => {
      // O superconjunto. Sem ele o canal perde as mensagens que SAEM de nós,
      // que é o caso multi-device da doutrina.
      expect(linha).toContain("message.any");
    });

    it(`${arquivo}: NÃO assina \`message\` sozinho`, () => {
      const eventos = (linha.split('"')[1] ?? "").split(",").map((e) => e.trim());
      expect(eventos, "`message` voltou — dobra o arquivo sem trazer mensagem nova").not.toContain(
        "message",
      );
    });

    it(`${arquivo}: os outros eventos continuam`, () => {
      for (const e of ["message.ack", "message.edited", "message.revoked", "session.status", "state.change"]) {
        expect(linha, `sumiu ${e}`).toContain(e);
      }
    });
  }
});

describe("os três composes assinam os mesmos eventos do canal por QR", () => {
  it("todos assinam `message.reaction` (sem ele a reação nunca chega)", () => {
    for (const arquivo of COMPOSES) {
      expect(
        eventosDe(arquivo),
        `${arquivo} não assina message.reaction — a reação do cliente não chega`,
      ).toContain("message.reaction");
    }
  });

  it("a lista de eventos é IDÊNTICA nos três (a divergência fica vermelha)", () => {
    const referencia = eventosDe(COMPOSES[0]!);
    for (const arquivo of COMPOSES) {
      expect(
        eventosDe(arquivo),
        `${arquivo} divergiu do ${COMPOSES[0]} — a instalação que sobe este compose não vê os mesmos eventos`,
      ).toEqual(referencia);
    }
  });
});
