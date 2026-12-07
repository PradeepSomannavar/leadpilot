import fs from "node:fs";
import path from "node:path";

import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { relativeWithForwardSlashes } from "./helpers/caminho";

import { AdminSidebar } from "@/components/admin/AdminSidebar";
import { Sidebar } from "@/components/shell/Sidebar";
import type { ActiveOrg, AuthUser } from "@/lib/auth/types";
import { InstallationBrandingProvider } from "@/lib/branding/contexto";

vi.mock("next/navigation", () => ({ usePathname: () => "/app/ai/agents", useRouter: () => ({ prefetch: vi.fn() }) }));
vi.mock("@/app/actions/shell/toggleSidebar", () => ({ toggleSidebar: vi.fn() }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (key: string) => key }));

vi.mock("@/components/connections/ConnectionHealthDot", () => ({
  ConnectionHealthDot: () => null,
}));


vi.mock("@/components/shell/ContadorDeCasos", () => ({ CaseCounter: () => null }));
vi.mock("@/components/shell/ContadorDaFila", () => ({ QueueCounter: () => null }));


vi.mock("@/components/shell/ContadorDeTarefas", () => ({ TaskCounter: () => null }));
vi.mock("@/components/shell/VersionFooter", () => ({ VersionFooter: () => null }));

const user = {
  id: "00000000-0000-4000-8000-000000000001",
  email: "dono@exemplo.test",
  is_platform_admin: false,
  organizations: [],
} as unknown as AuthUser;

const org = {
  orgId: "00000000-0000-4000-8000-0000000000aa",
  name: "Loja da Ana",
  role: "admin",
} as ActiveOrg;

vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => ({ user: user, activeOrg: org }),
}));


const BRAND_DATABASE = {
  name: "Sistema do Revendedor",
  logoUrl: "https://cdn.exemplo.test/revendedor.png",
  initial: "S",
} as const;


const PUBLIC_ENV_DO_BROWSER = {
  APP_NAME: BRAND_DATABASE.name,
  APP_LOGO_URL: BRAND_DATABASE.logoUrl,
};

type PublicEnv = Record<string, string> | undefined;

function renderWithEnvironment(inValue: PublicEnv, tree: React.ReactElement): string {
  (window as unknown as { __PUBLIC_ENV__?: unknown }).__PUBLIC_ENV__ = inValue;
  return renderToStaticMarkup(
    <InstallationBrandingProvider marca={BRAND_DATABASE}>{tree}</InstallationBrandingProvider>,
  );
}

beforeEach(() => {
  vi.stubEnv("APP_NAME", "");
  vi.stubEnv("APP_LOGO_URL", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
  delete (window as unknown as { __PUBLIC_ENV__?: unknown }).__PUBLIC_ENV__;
});

describe("the brand does not diverge between SSR and hydration", () => {
  it("sidebar renders EQUAL with and without branding in browser environment", () => {
    const inServer = renderWithEnvironment(undefined, <Sidebar collapsed={false} />);
    const inBrowser = renderWithEnvironment(PUBLIC_ENV_DO_BROWSER, <Sidebar collapsed={false} />);

    expect(
      inServer,
      "SSR e hidratação renderizaram HTML diferente para a MESMA marca. É React #418:\n" +
        "o componente voltou a ler a marca de uma fonte que só um dos lados enxerga\n" +
        "(`branding()` / `window.__PUBLIC_ENV__`) em vez do contexto alimentado pelo servidor.",
    ).toBe(inBrowser);
  });

  it("the platform admin bar too", () => {


    const inServer = renderWithEnvironment(undefined, <AdminSidebar userEmail="dono@exemplo.test" />);
    const inBrowser = renderWithEnvironment(
      PUBLIC_ENV_DO_BROWSER,
      <AdminSidebar userEmail="dono@exemplo.test" />,
    );

    expect(inServer).toBe(inBrowser);
  });

  it("VACUITY GUARD: with the logo in context, the bar really draws the `<img>`", () => {
    const inServer = renderWithEnvironment(undefined, <Sidebar collapsed={false} />);

    expect(inServer).toContain(`src="${BRAND_DATABASE.logoUrl}"`);
    expect(inServer).toContain(`alt="${BRAND_DATABASE.name}"`);

    expect(inServer).not.toContain(`>${BRAND_DATABASE.name}</span>`);
  });
});

describe("turnstile: `branding()` is server-only", () => {
  const ROOT = process.cwd();
  const RAIZES_VARRIDAS = ["app", "components", "hooks", "lib", "workers"] as const;

  function files(dir: string): string[] {
    const achados: string[] = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const complete = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
        achados.push(...files(complete));
      } else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
        achados.push(complete);
      }
    }
    return achados;
  }

  function withoutComments(source: string): string {
    return source
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .split("\n")
      .filter((row) => !row.trimStart().startsWith("//"))
      .join("\n");
  }

  const varridos = RAIZES_VARRIDAS.flatMap((r) => files(path.join(ROOT, r)));
  const callsBranding = (file: string) =>
    /\bbranding\(\)/.test(withoutComments(fs.readFileSync(file, "utf8")));

  it("the scan actually sees the file", () => {


    expect(varridos.length).toBeGreaterThan(500);
    const customers = varridos.filter((f) => /^["']use client["']/m.test(fs.readFileSync(f, "utf8")));
    expect(customers.length).toBeGreaterThan(100);
  });

  it("comment trimming drops the quote and PRESERVES the call", () => {

    expect(withoutComments(`{/*\n  fala de branding() na prosa\n*/}\nconst x = 1;`)).not.toMatch(
      /\bbranding\(\)/,
    );
    expect(withoutComments(`const nome = branding().name; // usa a marca`)).toMatch(/\bbranding\(\)/);
  });

  it("the `branding()` text in the CODE remains visible when scanning", () => {
    const expected = ["lib/branding.ts"];
    const seen = varridos.filter(callsBranding).map((f) => relativeWithForwardSlashes(ROOT, f));
    expect(expected.filter((e) => !seen.includes(e))).toEqual([]);
  });

  it("no component `\"use client\"` calls `branding()`", () => {
    const infratores = varridos.filter(
      (file) =>
        /^["']use client["']/m.test(fs.readFileSync(file, "utf8")) && callsBranding(file),
    );

    expect(
      infratores.map((f) => relativeWithForwardSlashes(ROOT, f)),
      "`branding()` lê `window.__PUBLIC_ENV__` no navegador e `process.env` no\n" +
        "servidor, e as duas fontes divergem desde que o layout raiz passou a\n" +
        "injetar a marca do BANCO. Num client component isso é hydration mismatch\n" +
        "(React #418). Use `useMarcaDaInstalacao()` de `lib/branding/contexto.tsx`.",
    ).toEqual([]);
  });

  it("the root layout mounts the provider around `children`", () => {
    const layoutRoot = fs.readFileSync(path.join(ROOT, "app/layout.tsx"), "utf8");
    expect(layoutRoot).toMatch(/<InstallationBrandingProvider\s/);
    expect(layoutRoot).toMatch(/<MarcaDosClientComponents>/);
  });
});
