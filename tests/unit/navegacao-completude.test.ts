import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { NAV_DESTINATIONS, NAV_GROUPS } from "@/lib/navigation/registry";

const ROOT = process.cwd();
const BASE = path.join(ROOT, "app", "app");

const NAV_ALLOWLIST: Record<string, string> = {
  "/app": "redirect para /app/inbox — não é tela, é o ponto de entrada",
  "/app/ai/agents/new":
    "sub-fluxo de criar agente, alcançado pelo botão dentro da lista de Agentes",
  "/app/team/invite": "sub-fluxo de convite, alcançado de dentro de Equipe",
  "/app/team/novo":
    "sub-fluxo de criar usuário com senha provisória (#3876), alcançado pelo botão dentro de Equipe — mesma natureza do /app/team/invite",
  "/app/campaigns/new":
    "sub-fluxo de criar campanha, alcançado pelo botão dentro da lista de Campanhas",
  "/app/campaigns/settings":
    "padrões de campanha da organização, alcançados pelo botão dentro da lista de Campanhas — é ajuste que se faz uma vez, não tela de uso diário",
  "/app/settings/tenant/whatsapp": "redirect legado para /app/connections; mantido por links salvos",
  "/app/settings/canal-oficial":
    "redirect para /app/connections?aba=oficial desde o PR #105 — conectar canal passou a ter um lugar só. Conexões é a porta; a aba é navegação interna dela",
  "/app/settings/templates":
    "redirect para /app/connections?aba=oficial&sub=templates — template da Meta só existe por causa do canal oficial, e vive como sub-aba dele",
  "/app/settings/atualizacao":
    "porta é o rodapé de versão (VersionFooter), que aparece justamente quando há versão nova — melhor que um card fixo. Além disso é só do dono do servidor (is_platform_admin), papel que o registro não modela",
  "/app/proposals/novo":
    "sub-fluxo de criação de proposta, alcançado pelo botão 'Nova proposta' em /app/proposals",
};


function routesInDisk(dir: string, prefix = "/app"): string[] {
  const routes: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isFile() && entry.name === "page.tsx") routes.push(prefix);
    if (!entry.isDirectory()) continue;


    if (entry.name.startsWith("_") || entry.name.startsWith("[")) continue;
    routes.push(...routesInDisk(path.join(dir, entry.name), `${prefix}/${entry.name}`));
  }
  return routes;
}

const ROUTES = routesInDisk(BASE).sort();
const IN_RECORD = new Set(NAV_DESTINATIONS.map((d) => d.href));
const HUBS = NAV_GROUPS.flatMap((g) => (g.hub ? [g.hub.href] : []));

describe("completeness of navigation", () => {
  it("found the app's routes — if this resets, the rest of the file proves nothing", () => {
    expect(ROUTES.length).toBeGreaterThan(20);
  });

  it("every screen has a port: it is in the registry or in the justified allowlist", () => {


    const withoutPort = ROUTES.filter(
      (r) => !IN_RECORD.has(r) && !HUBS.includes(r) && !(r in NAV_ALLOWLIST),
    );
    expect(
      withoutPort,
      `Tela sem porta — existe mas não se chega nela pela navegação.\n` +
        `Declare em lib/navigation/catalogo.ts (NAV_CATALOG), com seu grupo, ou\n` +
        `à NAV_ALLOWLIST deste arquivo COM a justificativa:\n  ${withoutPort.join("\n  ")}`,
    ).toEqual([]);
  });

  it("every record destination points to a screen that exists", () => {
    const mortos = NAV_DESTINATIONS.map((d) => d.href).filter((h) => !ROUTES.includes(h));
    expect(mortos, `Link morto no registro:\n  ${mortos.join("\n  ")}`).toEqual([]);
  });

  it("every group hub points to a screen that exists", () => {
    const mortos = HUBS.filter((h) => !ROUTES.includes(h));
    expect(mortos, `Hub apontando para rota inexistente:\n  ${mortos.join("\n  ")}`).toEqual([]);
  });

  it("the allowlist does not store routes that have already died", () => {
    const obsoletas = Object.keys(NAV_ALLOWLIST).filter((r) => !ROUTES.includes(r));
    expect(obsoletas, `Allowlist cita rota que não existe mais:\n  ${obsoletas.join("\n  ")}`).toEqual(
      [],
    );
  });

  it("every allowlist entry explains why", () => {
    const withoutJustification = Object.entries(NAV_ALLOWLIST)
      .filter(([, reason]) => reason.trim().length < 20)
      .map(([route]) => route);
    expect(withoutJustification).toEqual([]);
  });
});
