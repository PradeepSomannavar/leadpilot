import { readFileSync } from "node:fs";

import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ aceita: null as string | null, perfil: null as string | null }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(h.aceita ? { "accept-language": h.aceita } : {}),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    auth: {
      getUser: vi.fn(async () => ({
        data: { user: h.perfil ? { id: "u1", user_metadata: { locale: h.perfil } } : null },
      })),
    },
  })),
}));
vi.mock("@/lib/branding/saida", () => ({
  outputBranding: vi.fn(async () => ({
    nome: "Vendas Turbo", logoUrl: null, accent: "#2f6f4e", accentFg: "#ffffff", origens: { nome: "banco", cor: "banco" },
  })),
}));

import { traduzir } from "@/lib/i18n/dicionario";

async function fachada(): Promise<string> {


  const { useT } = await import("@/hooks/i18n/useT");

  function Probe() {
    const t = useT();
    return <span data-sonda="1">{t("Create account")}</span>;
  }
  const { default: PublicLayout } = await import("@/app/(public)/layout");
  const html = renderToStaticMarkup(await PublicLayout({ children: <Probe /> }));
  const find = html.match(/<span data-sonda="1">([^<]*)<\/span>/);
  if (!find) throw new Error("a sonda não renderizou dentro da casca");
  return find[1] ?? "";
}

describe("the shell of the access screens follows the visitor's language", () => {
  beforeEach(() => {
    vi.resetModules();
    h.aceita = null;
    h.perfil = null;
  });


  it("no session and no header: the default, Portuguese", async () => {
    expect(await fachada()).toBe("Create account");
  });

  it("with session, the profile beats the browser", async () => {
    h.perfil = "pt-BR";
    h.aceita = "es-ES";
    expect(await fachada()).toBe("Create account");
  });

  it("shell and pages resolve language by the same function", () => {
    for (const file of ["app/(public)/layout.tsx", "app/(public)/signup/page.tsx", "app/(public)/login/page.tsx"]) {
      expect(readFileSync(file, "utf8"), file).toMatch(/await idiomaDoVisitante\(/);
    }
  });
});
