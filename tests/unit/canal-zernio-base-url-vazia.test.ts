import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { zernioBaseUrl } from "@/lib/channels/zernio/credentials";

const CHAVE = "ZERNIO_API_BASE_URL";
const PRODUCAO = "https://zernio.com/api";

let original: string | undefined;
beforeEach(() => {
  original = process.env[CHAVE];
});
afterEach(() => {
  if (original === undefined) delete process.env[CHAVE];
  else process.env[CHAVE] = original;
});

describe("zernioBaseUrl honra o que o .env.example promete", () => {
  it("VAZIA cai na produção do provedor — a promessa escrita no .env.example", () => {
    process.env[CHAVE] = "";
    expect(zernioBaseUrl()).toBe(PRODUCAO);
  });

  it("AUSENTE cai na produção do provedor", () => {
    delete process.env[CHAVE];
    expect(zernioBaseUrl()).toBe(PRODUCAO);
  });

  it("só espaço em branco também cai na produção", () => {
    // Uma linha `ZERNIO_API_BASE_URL= ` com um espaço sobrando não é um
    // endereço, e montaria a mesma URL sem host.
    process.env[CHAVE] = "   ";
    expect(zernioBaseUrl()).toBe(PRODUCAO);
  });

  it("valor real continua vencendo — o override de homologação segue existindo", () => {
    // O caso que dá sentido aos de cima: a correção não pode ter matado o
    // motivo de a variável existir.
    process.env[CHAVE] = "https://homologacao.zernio.com/api";
    expect(zernioBaseUrl()).toBe("https://homologacao.zernio.com/api");
  });

  it("espaço em volta de um valor real é aparado, não herdado", () => {
    process.env[CHAVE] = "  https://homologacao.zernio.com/api  ";
    expect(zernioBaseUrl()).toBe("https://homologacao.zernio.com/api");
  });

  it("o que a função devolve monta uma URL ABSOLUTA — a falha era esta", () => {
    process.env[CHAVE] = "";
    const url = `${zernioBaseUrl()}/v1/inbox/conversations`;
    expect(() => new URL(url)).not.toThrow();
    expect(new URL(url).host).toBe("zernio.com");
  });
});
