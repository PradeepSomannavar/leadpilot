import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  redirect: vi.fn((destino: string) => {
    throw new Error(`NEXT_REDIRECT:${destino}`);
  }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: null } }) },
  }),
}));
vi.mock("@/lib/i18n/idiomaAnonimo", () => ({ idiomaDoVisitante: async () => "pt-BR" }));
vi.mock("@/lib/legal/operador", () => ({
  resolverOperador: async () => ({
    sistema: "Marca da Revenda",
    nome: null,
    razaoSocial: null,
    cnpj: null,
    dpoEmail: null,
    politicaPropria: null,
    resolvido: false,
    // Coluna vazia = Brasil (lib/legal/perfil-do-pais.ts). O vocabulário da
    // política em PT é coberto por `lgpd-rotulos-por-pais.test.tsx` (#2344).
    pais: null as string | null,
  }),
  nomeDoOperador: () => "the operator of this installation",
}));

import PrivacyPage from "./page";

describe("/legal/privacy — seção dos dados do Google", () => {
  // O Google recusou a verificação do app porque a política padrão explicava a
  // LGPD e não dizia nada sobre os dados da conta Google. Cada trecho abaixo é
  // uma exigência da política de dados de usuário dos serviços de API do Google.
  it("declara o que é lido, para quê, que não se vende nem treina modelo, e como desfazer", async () => {
    const { container } = render(await PrivacyPage());
    const texto = container.textContent ?? "";

    expect(container.querySelector("#dados-do-google")).not.toBeNull();
    expect(texto).toContain("9. Google data (Calendar, Meet and Google Ads)");
    expect(texto).toContain("Google Calendar:");
    expect(texto).toContain("The system doesn't read emails.");
    expect(texto).toContain("Google Meet:");
    expect(texto).toContain("create Google Meet meeting spaces when the organization turns on Meet with open access; only the generated link is returned by Google and stored on the operator's server for the invitation.");
    expect(texto).toContain("Google Ads:");
    expect(texto).toContain("não são vendidos");
    expect(texto).toContain("não são usados para publicidade");
    expect(texto).toContain("não são usados para treinar modelos de inteligência artificial");
    expect(texto).toContain("Política de Dados de Usuário dos Serviços de API do Google");
    expect(texto).toContain("requisitos de Uso Limitado");
    expect(texto).toContain("Agenda → Desconectar");

    const revogar = container.querySelector('a[href="https://myaccount.google.com/permissions"]');
    expect(revogar).not.toBeNull();
  });

  it("a política continua sendo a mesma LGPD de antes: as oito seções originais seguem", async () => {
    const { container } = render(await PrivacyPage());
    const titulos = Array.from(container.querySelectorAll("h2")).map((h) => h.textContent);
    expect(titulos.slice(0, 8)).toEqual([
      "1. Who is the data controller",
      "2. What data is processed",
      "3. What they're used for",
      "4. Who they're shared with",
      "5. For how long",
      "6. Your rights",
      "7. Security",
      "8. Data protection officer and contact",
    ]);
  });
});
