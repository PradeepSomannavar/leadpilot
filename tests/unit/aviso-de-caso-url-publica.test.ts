import { describe, expect, it } from "vitest";

import { linkDoCaso, urlPublicaUsavel } from "@/lib/escalacao/url-publica";

describe("urlPublicaUsavel", () => {
  it("recusa o default de desenvolvimento e o placeholder do build", () => {
    expect(urlPublicaUsavel("http://localhost:3000")).toBe(false);
    expect(urlPublicaUsavel("http://127.0.0.1:3000")).toBe(false);
    expect(urlPublicaUsavel("https://placeholder.invalid")).toBe(false);
    expect(urlPublicaUsavel("https://placeholder.invalid/app")).toBe(false);
  });

  it("recusa endereço que não é endereço", () => {
    expect(urlPublicaUsavel("")).toBe(false);
    expect(urlPublicaUsavel(null)).toBe(false);
    expect(urlPublicaUsavel("crm.exemplo.com.br")).toBe(false);
    expect(urlPublicaUsavel("ftp://crm.exemplo.com.br")).toBe(false);
  });

  it("recusa host que só existe dentro da máquina ou da rede do contêiner", () => {
    // `app` é o nome do serviço no `docker-compose.prod.yml`: ele resolve dentro
    // da rede do Docker e em lugar nenhum fora dela.
    expect(urlPublicaUsavel("http://app:3000")).toBe(false);
    expect(urlPublicaUsavel("http://192.168.0.10")).toBe(false);
    expect(urlPublicaUsavel("http://10.0.0.5:3000")).toBe(false);
  });

  it("aceita domínio real, com ou sem caminho", () => {
    expect(urlPublicaUsavel("https://crm.exemplo.com.br")).toBe(true);
    expect(urlPublicaUsavel("https://crm.exemplo.com.br/")).toBe(true);
    expect(urlPublicaUsavel("http://crm.exemplo.com.br")).toBe(true);
  });
});

describe("linkDoCaso", () => {
  it("monta o endereço do caso sem barra dupla, venha a base com ou sem barra", () => {
    const id = "0b1f7a2e-0000-4000-8000-000000000000";
    expect(linkDoCaso("https://crm.exemplo.com.br", id)).toBe(
      `https://crm.exemplo.com.br/app/ai/cases?caso=${id}`,
    );
    expect(linkDoCaso("https://crm.exemplo.com.br/", id)).toBe(
      `https://crm.exemplo.com.br/app/ai/cases?caso=${id}`,
    );
  });
});
