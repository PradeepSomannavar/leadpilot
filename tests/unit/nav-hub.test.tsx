import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";

import { NavHub } from "@/components/shell/NavHub";
import type { ExtensionGuideView } from "@/lib/extensions/view";
import { hubSections } from "@/lib/navigation/registry";

afterEach(cleanup);

describe("NavHub", () => {
  const extensionGuide: ExtensionGuideView = {
    organization_id: "00000000-0000-4000-8000-000000000001",
    installation_id: "00000000-0000-4000-8000-000000000002",
    version: "1.0.0",
    revision: 3,
    configuration: { density: "compact", show_description: false },
    manifest: {
      format_version: 1,
      profile: "declarative",
      publisher: "equipe-exemplo",
      name: "rotina-comercial",
      version: "1.0.0",
      license: "MIT",
      host_api: { min: 1, max: 2 },
      permissions: ["navigation.tasks"],
      dependencies: [],
      data: { mode: "none" },
      display: {
        title: { "pt-BR": "Rotina comercial", es: "Rutina comercial" },
        summary: { "pt-BR": "Organize os próximos passos." },
        category: "sales",
        icon: "ListChecks",
      },
      configuration: { density: "comfortable", show_description: true },
      contributions: {
        crm_cards: [
          {
            id: "primeiro-passo",
            title: { "pt-BR": "Comece por aqui", es: "Empieza aquí" },
            description: { "pt-BR": "Uma descrição que a configuração esconde." },
            icon: "Lightbulb",
            blocks: [],
            action: { label: { "pt-BR": "Abrir tarefas" }, capability: "tasks.open" },
          },
        ],
      },
    },
  };

  it("apresenta a IA nas três etapas da jornada, na ordem", () => {
    render(<NavHub modulosLigados={[]} group="ia" isPlatformAdmin role={null} title="AI agent" subtitle="" />);
    const secoes = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent?.trim());
    expect(secoes).toEqual(["Set up the agent", "Teach the agent", "Monitor the agent"]);
  });

  it("desenterra Conhecimento, que só existia atrás das abas", () => {
    render(<NavHub modulosLigados={[]} group="ia" isPlatformAdmin role={null} title="AI agent" subtitle="" />);
    const link = screen.getByRole("link", { name: /Knowledge/ });
    expect(link).toHaveAttribute("href", "/app/ai/knowledge/sources");
  });

  it("cada card explica para que serve — é o que o sidebar não cabe dizer", () => {
    render(<NavHub modulosLigados={[]} group="ia" isPlatformAdmin role={null} title="AI agent" subtitle="" />);
    const link = screen.getByRole("link", { name: /Knowledge/ });
    expect(link.textContent).toMatch(/The materials the agent checks before answering about your business\./i);
  });

  it("mostra também o que já está no sidebar — é inventário, não sobra", () => {
    render(<NavHub modulosLigados={[]} group="ia" isPlatformAdmin role={null} title="AI agent" subtitle="" />);
    expect(screen.getByRole("link", { name: /Agents/ })).toBeTruthy();
  });

  it("o viewer vê Extensões e Dados externos; a seção aparece filtrada, sem API Tokens nem LGPD", () => {
    render(
      <NavHub modulosLigados={["banco_externo"]} group="organizacao" isPlatformAdmin={false} role="viewer" title="Org" subtitle="" />,
    );
    const secoes = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent?.trim());
    expect(secoes).toContain("Your account");
    expect(secoes).toContain("Your company");
    expect(secoes).toContain("Data and access");
    expect(screen.getByRole("link", { name: /Extensions/ })).toHaveAttribute(
      "href",
      "/app/extensions",
    );
    expect(screen.getByRole("link", { name: /External data/ })).toHaveAttribute(
      "href",
      "/app/integracao-dados",
    );
    expect(screen.queryByRole("link", { name: /API Tokens/ })).toBeNull();
    expect(screen.queryByRole("link", { name: /LGPD/ })).toBeNull();
  });

  it("a porta do banco externo só existe com o módulo ligado na instalação (doc 37)", () => {
    render(
      <NavHub group="organizacao" isPlatformAdmin={false} role="admin" title="Org" subtitle="" modulosLigados={[]} />,
    );
    expect(screen.queryByRole("link", { name: /External data/ })).toBeNull();
    expect(screen.getByRole("link", { name: /API Tokens/ })).toBeTruthy();
    cleanup();

    render(
      <NavHub group="organizacao" isPlatformAdmin={false} role="viewer" title="Org" subtitle="" modulosLigados={[]} />,
    );
    const secoes = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent?.trim());
    expect(secoes).not.toContain("Data and access");
    cleanup();

    render(
      <NavHub
        group="organizacao"
        isPlatformAdmin={false}
        role="viewer"
        title="Org"
        subtitle=""
        modulosLigados={["banco_externo"]}
      />,
    );
    expect(screen.getByRole("link", { name: /External data/ })).toHaveAttribute(
      "href",
      "/app/integracao-dados",
    );
  });

  it("a porta de Propostas no hub do CRM some com a capacidade desligada e volta ligada", () => {
    render(
      <NavHub group="crm" isPlatformAdmin={false} role="admin" title="CRM" subtitle="" modulosLigados={[]} capacidadesLigadas={[]} />,
    );
    expect(screen.queryByRole("link", { name: /Proposals/ })).toBeNull();
    cleanup();

    render(
      <NavHub
        group="crm"
        isPlatformAdmin={false}
        role="admin"
        title="CRM"
        subtitle=""
        modulosLigados={[]}
        capacidadesLigadas={["propostas"]}
      />,
    );
    expect(screen.getByRole("link", { name: /Proposals/ })).toHaveAttribute("href", "/app/proposals");
  });

  it("agrupa os cards sob a própria seção, não numa lista solta", () => {
    render(<NavHub modulosLigados={[]} group="ia" isPlatformAdmin role={null} title="AI agent" subtitle="" />);
    const ensinar = screen.getByRole("region", { name: "Teach the agent" });
    expect(within(ensinar).getByRole("link", { name: /Memory/ })).toBeTruthy();
    expect(within(ensinar).queryByRole("link", { name: /Credentials/ })).toBeNull();
  });




  it("expõe falha de leitura das contribuições sem derrubar o hub do CRM", () => {
    render(
      <NavHub modulosLigados={[]}
        group="crm"
        isPlatformAdmin={false}
        role="viewer"
        title="CRM"
        subtitle=""
        extensionsUnavailable
      />,
    );

    expect(
      screen.getByRole("heading", { name: "Couldn't check the installed guides" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Manage extensions" })).toHaveAttribute(
      "href",
      "/app/extensions",
    );
  });
});
