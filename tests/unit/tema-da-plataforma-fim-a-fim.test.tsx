import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { TemaDeExtensao } from "@/lib/extensions/tema";

const mocks = vi.hoisted(() => ({
  admin: vi.fn(),
  valorDaInstalacao: vi.fn(),
}));

vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.admin }));
vi.mock("@/lib/instalacao/config", () => ({
  valorDaInstalacao: mocks.valorDaInstalacao,
  gravarPelaTela: vi.fn(),
  voltarAoAmbiente: vi.fn(),
}));

import { EstiloDoTemaDaPlataforma } from "@/app/tema-da-plataforma";
import { invalidarTemaDaPlataforma } from "@/lib/extensions/tema-da-plataforma";

const INSTALLATION = {
  id: "11111111-1111-4111-8111-111111111111",
  publisher: "acme",
  name: "tema-do-cliente",
  version: "1.2.0",
  removed_at: null,
  extension_artifacts: {
    manifest: {
      contributions: {
        theme: {
          palette: "mist",
          claro: {
            "--color-bg": "#f6f6f4",
            "--color-border": "#e7e3da",
            "--color-accent": "var(--color-accent-600)",
            "--color-accent-600": "#33475b",
          },
          escuro: {
            "--color-bg": "#11151c",
            "--color-border": "#2a2f38",
            "--color-accent": "var(--color-accent-400)",
            "--color-accent-400": "#8fa8be",
          },
        } satisfies TemaDeExtensao,
      },
    },
  },
};

function customerFalse(result: () => { data: unknown; error: unknown }) {
  const functionObjectnativecode = {
    select: () => functionObjectnativecode,
    eq: () => functionObjectnativecode,
    is: () => functionObjectnativecode,
    order: () => functionObjectnativecode,
    limit: () => functionObjectnativecode,
    maybeSingle: async () => result(),
    then: (ok: (v: { data: unknown; error: unknown }) => unknown) =>
      Promise.resolve(result()).then(ok),
  };
  return { from: () => functionObjectnativecode };
}

async function documentLayout() {
  return renderToStaticMarkup(
    <html lang="pt-BR" data-theme="light">
      {/* eslint-disable-next-line @next/next/no-head-element -- the test document IS
          the root layout `<html>`; it is not a Next page, but the SSR it performs. */}
      <head>{await EstiloDoTemaDaPlataforma()}</head>
      <body />
    </html>,
  );
}

describe("platform theme — from recording to document `<style>`", () => {
  beforeEach(() => {
    vi.clearAllMocks();


    invalidarTemaDaPlataforma();
    mocks.valorDaInstalacao.mockResolvedValue({ valor: null, fonte: "env" });
    mocks.admin.mockReturnValue(customerFalse(() => ({ data: null, error: null })));
  });

  it("with the choice saved, the document receives the block in `:root:root` and without accent", async () => {
    mocks.valorDaInstalacao.mockResolvedValue({ valor: INSTALLATION.id, fonte: "banco" });
    mocks.admin.mockReturnValue(customerFalse(() => ({ data: INSTALLATION, error: null })));

    const html = await documentLayout();

    expect(html).toContain('<style id="tema-da-plataforma">');
    expect(html).toContain(":root:root {");
    expect(html).toContain(':root:root[data-theme="dark"] {');
    expect(html).toContain("--color-bg: #f6f6f4");

    expect(html).not.toContain("--color-accent");

    expect(html).not.toContain("body:has");
  });

  it("without recorded choice, the document does NOT gain `<style>` none", async () => {
    const html = await documentLayout();

    expect(html).not.toContain("<style");
    expect(html).not.toContain("--color-bg");
  });

  it("choice that has aged (installation disappeared) also doesn't paint anything", async () => {
    mocks.valorDaInstalacao.mockResolvedValue({ valor: INSTALLATION.id, fonte: "banco" });
    mocks.admin.mockReturnValue(customerFalse(() => ({ data: null, error: null })));

    expect(await documentLayout()).not.toContain("<style");
  });
});
