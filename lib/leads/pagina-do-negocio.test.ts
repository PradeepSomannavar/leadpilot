// lib/leads/pagina-do-negocio.test.ts
import { describe, expect, it } from "vitest";

import { hrefDaPaginaDoNegocio, hrefDeVoltar } from "./pagina-do-negocio";

describe("hrefDaPaginaDoNegocio", () => {
  it("links to deal page and retains board URL WITH filter", () => {
    const href = hrefDaPaginaDoNegocio(
      "lead-1",
      "/app/pipelines/funil-1",
      "tag=quente&status=open&visao=lista&lead=lead-1",
    );
    const url = new URL(href, "https://app.exemplo");


    expect(url.pathname).toBe("/app/leads/lead-1/pagina");

    expect(url.searchParams.get("voltar")).toBe(
      "/app/pipelines/funil-1?tag=quente&status=open&visao=lista",
    );
  });

  it("removes `lead=` from return URL so return does not reopen expanded panel", () => {
    const href = hrefDaPaginaDoNegocio("lead-1", "/app/pipelines/funil-1", "lead=lead-1");
    const url = new URL(href, "https://app.exemplo");
    expect(url.searchParams.get("voltar")).toBe("/app/pipelines/funil-1");
  });

  it("unfiltered board remains valid return destination", () => {
    const href = hrefDaPaginaDoNegocio("lead-1", "/app/pipelines/funil-1", new URLSearchParams());
    const url = new URL(href, "https://app.exemplo");
    expect(url.searchParams.get("voltar")).toBe("/app/pipelines/funil-1");
  });
});

describe("hrefDeVoltar", () => {
  it("returns source board with filter when it is the board screen", () => {
    expect(hrefDeVoltar("/app/pipelines/funil-1?tag=quente", "funil-1")).toBe(
      "/app/pipelines/funil-1?tag=quente",
    );
  });

  it("without `voltar` (direct link), falls back to THIS deal's board", () => {
    expect(hrefDeVoltar(undefined, "funil-9")).toBe("/app/pipelines/funil-9");
    expect(hrefDeVoltar(null, "funil-9")).toBe("/app/pipelines/funil-9");
  });

  it("rejects destinations outside board screen: no open redirect", () => {
    for (const tampered of [
      "https://exemplo.invalido/app/pipelines/funil-1",
      "//exemplo.invalido/app/pipelines/funil-1",
      "/app/inbox?id=1",
      "/app/pipelines/../../admin",
    ]) {
      expect(hrefDeVoltar(tampered, "funil-9"), tampered).toBe("/app/pipelines/funil-9");
    }
  });
});
