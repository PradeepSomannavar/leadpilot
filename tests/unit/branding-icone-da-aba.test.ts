import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { isPublicPath, PUBLIC_PATHS } from "@/lib/auth/public-paths";
import { ICONE_DESENHADO, iconeDaAba, letraDoIcone } from "@/lib/branding/icone";

const RAIZ = process.cwd();

describe("letra do ícone da aba", () => {
  it("usa a primeira letra do nome, em caixa alta", () => {
    expect(letraDoIcone("Vendas Turbo")).toBe("V");
    expect(letraDoIcone("  acme crm  ")).toBe("A");
  });

  it("aceita acento — restringir ao ASCII devolveria a segunda letra", () => {
    // "Ótimo CRM" com `[A-Za-z]` renderizaria "T". Em português isso não é
    // borda: é uma fatia grande dos nomes possíveis.
    expect(letraDoIcone("Ótimo CRM")).toBe("Ó");
    expect(letraDoIcone("Ácaro")).toBe("Á");
  });

  it("pula o emoji e pega a primeira letra de verdade", () => {
    expect(letraDoIcone("🚀 Foguete")).toBe("F");
    expect(letraDoIcone("★ Estrela")).toBe("E");
  });

  it("devolve null quando não há letra nenhuma — e NÃO a inicial do produto", () => {
    expect(letraDoIcone("🚀")).toBeNull();
    expect(letraDoIcone("   ")).toBeNull();
    expect(letraDoIcone("···")).toBeNull();
  });

  it("dígito conta como letra — marca que começa com número tem ícone", () => {
    expect(letraDoIcone("360 Vendas")).toBe("3");
  });
});

describe("o ícone carrega para quem NÃO entrou", () => {
  it("/icon é caminho público", () => {
    expect(isPublicPath("/icon")).toBe(true);
  });

  it("/manifest.webmanifest é caminho público", () => {
    expect(isPublicPath("/manifest.webmanifest")).toBe(true);
  });

  it("a entrada é ancorada — não abre /icon-secreto nem /admin/icon", () => {
    // Regex de caminho público sem âncora é como allowlist vira buraco.
    expect(isPublicPath("/iconografia")).toBe(false);
    expect(isPublicPath("/admin/icon")).toBe(false);
    expect(isPublicPath("/icon/../app")).toBe(false);
  });

  it("a rota existe no disco com o nome que a regex espera", () => {
    expect(fs.existsSync(path.join(RAIZ, "app/icon.tsx"))).toBe(true);
    expect(PUBLIC_PATHS.some((re) => re.source === String.raw`^\/icon$`)).toBe(true);
  });

  it("o ícone é gerado em runtime, nunca congelado no build", () => {
    const icone = fs.readFileSync(path.join(RAIZ, "app/icon.tsx"), "utf8");
    expect(icone).toMatch(/export const dynamic\s*=\s*"force-dynamic"/);
    // E a marca tem de vir do resolvedor, não de literal.
    expect(icone).toMatch(/marcaDaSaida\(null\)/);
  });

  it("o layout declara o ícone — é o que mata o pedido a /favicon.ico", () => {
    const layout = fs.readFileSync(path.join(RAIZ, "app/layout.tsx"), "utf8");
    expect(layout).toMatch(/icons:\s*\{\s*icon:\s*iconeDaAba\(/);
    expect(ICONE_DESENHADO).toBe("/icon");
  });
});

describe("ícone da aba subido em /admin/marca (migration 0443)", () => {
  const BASE = "https://proj.supabase.co";
  const CAMINHO = "platform/33333333-3333-4333-8333-333333333333.png";

  it("sem arquivo, a aba segue com o ícone desenhado", () => {
    expect(iconeDaAba(null, BASE)).toBe("/icon");
    expect(iconeDaAba(undefined, BASE)).toBe("/icon");
    expect(iconeDaAba("   ", BASE)).toBe("/icon");
  });

  it("com arquivo, aponta para a URL pública dele no bucket da marca", () => {
    expect(iconeDaAba(CAMINHO, BASE)).toBe(
      `${BASE}/storage/v1/object/public/brand-logos/${CAMINHO}`,
    );
  });

  it("sem base de storage conhecida, não monta URL relativa — cai no desenhado", () => {
    // Uma URL relativa (`/storage/v1/...`) iria ao próprio app e voltaria 404.
    expect(iconeDaAba(CAMINHO, "")).toBe("/icon");
  });
});
