import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  headers: vi.fn(),
  css: vi.fn(),
}));

vi.mock("next/headers", () => ({ headers: mocks.headers }));
vi.mock("@/lib/extensions/tema-da-plataforma", () => ({
  cssDoTemaDaPlataforma: mocks.css,
}));

import { EstiloDoTemaDaPlataforma } from "@/app/tema-da-plataforma";

const CSS_DO_THEME = `:root:root {
  --color-bg: #f6f6f4;
}
:root:root[data-theme="dark"] {
  --color-bg: #11151c;
}`;


async function document() {
  return renderToStaticMarkup(
    <html lang="pt-BR" data-theme="light">
      {/* eslint-disable-next-line @next/next/no-head-element -- the test document IS
          the root layout `<html>`; it is not a Next page, but the SSR it performs. */}
      <head>{await EstiloDoTemaDaPlataforma()}</head>
      <body />
    </html>,
  );
}

describe("platform theme in root layout", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.headers.mockResolvedValue(new Headers());
  });

  it("with a chosen theme, `<style>` exists in `<html>` and brings the scope of the installation", async () => {
    mocks.css.mockResolvedValue(CSS_DO_THEME);

    const html = await document();

    expect(html).toContain('<style id="tema-da-plataforma">');
    expect(html).toContain(":root:root {");
    expect(html.indexOf('<style id="tema-da-plataforma">')).toBeLessThan(html.indexOf("</head>"));
  });

  it("without choice, there is NO `<style>` — nothing changes for those who don't use it", async () => {
    mocks.css.mockResolvedValue(null);

    const html = await document();

    expect(html).not.toContain("<style");
    expect(html).not.toContain("tema-da-plataforma");
    expect(html).not.toContain("--color-bg");
  });

  it("reading receives the sheet offline when the request brings `?sem_css=1`", async () => {
    mocks.css.mockResolvedValue(null);
    mocks.headers.mockResolvedValue(new Headers({ "x-sem-css-personalizado": "1" }));

    await document();

    expect(mocks.css).toHaveBeenCalledWith(true);
  });

  it("the connected sheet is requested as `false` — the switch only acts when someone asks", async () => {
    mocks.css.mockResolvedValue(null);

    await document();

    expect(mocks.css).toHaveBeenCalledWith(false);
  });
});
