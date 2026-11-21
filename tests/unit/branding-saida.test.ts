import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { melhorFrenteSobre } from "@/lib/branding/contraste";
import { stop } from "@/lib/branding/rampa";
import { REGUA_DO_PRODUTO } from "@/lib/branding/regua-do-produto";

/** O que a leitura de `organizations` vai devolver no caso corrente. */
let respostaDaOrganizacao: { data: unknown; error: unknown } = { data: null, error: null };
/** Quando ligado, `createAdminClient()` explode — a simulação do banco fora. */
let clienteExplode = false;

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    if (clienteExplode) throw new Error("conexão recusada");
    return {
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => respostaDaOrganizacao,
          }),
        }),
      }),
    };
  },
}));

let linhaDaInstalacao: {
  app_name?: string | null;
  logo_url?: string | null;
  accent_hex?: string | null;
} | null = null;

vi.mock("@/lib/branding/instalacao", () => ({
  marcaDaInstalacao: async () => linhaDaInstalacao,
}));

/** A régua manda: nada de literal. Grau 600 do tema claro do produto. */
const ACCENT_DO_PRODUTO = stop(
  REGUA_DO_PRODUTO.rampaDoProduto,
  REGUA_DO_PRODUTO.claro.indices.accent,
);

async function carregar() {
  vi.resetModules();
  return import("@/lib/branding/saida");
}

beforeEach(() => {
  respostaDaOrganizacao = { data: null, error: null };
  clienteExplode = false;
  linhaDaInstalacao = null;
  vi.stubEnv("APP_NAME", "");
  vi.stubEnv("APP_ACCENT_HEX", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("marcaDaSaida — o piso", () => {
  it("sem marca em lugar nenhum, devolve o accent DO PRODUTO, lido da régua", async () => {
    const { marcaDaSaida } = await carregar();
    const marca = await marcaDaSaida(null);

    expect(marca.accent).toBe(ACCENT_DO_PRODUTO);
    expect(marca.origens.cor).toBe("padrao");
  });

  it("o piso é o grau que a régua declara como accent claro, não um hex escrito aqui", async () => {
    expect(REGUA_DO_PRODUTO.claro.indices.accent).toBe(6);
    expect(ACCENT_DO_PRODUTO).toBe(REGUA_DO_PRODUTO.rampaDoProduto[6]);
  });

  it("a frente do accent é CALCULADA, nunca branco fixo", async () => {
    const { marcaDaSaida } = await carregar();
    // Amarelo é o caso que o `#ffffff` fixo estragava: texto branco sobre
    // amarelo é ilegível, e é justamente a cor que um cliente cola sem avisar.
    linhaDaInstalacao = { accent_hex: "#f5c518" };

    const marca = await marcaDaSaida(null);
    expect(marca.accentFg).toBe(melhorFrenteSobre(marca.accent));
    expect(["#000000", "#ffffff"]).toContain(marca.accentFg);
  });
});

describe("marcaDaSaida — as duas classes", () => {
  it("classe B (sem organização) resolve a marca da INSTALAÇÃO", async () => {
    const { marcaDaSaida } = await carregar();
    linhaDaInstalacao = { app_name: "Vendas Turbo", accent_hex: "#2563eb" };

    const marca = await marcaDaSaida(null);
    expect(marca.nome).toBe("Vendas Turbo");
    expect(marca.origens.nome).toBe("banco");
    expect(marca.accent).not.toBe(ACCENT_DO_PRODUTO);
  });

  it("divergência: nome do BANCO vence o do `.env` quando os dois existem", async () => {
    const { marcaDaSaida } = await carregar();
    linhaDaInstalacao = { app_name: "Marca Configurada na Tela", accent_hex: "#2563eb" };
    vi.stubEnv("APP_NAME", "Nome Velho do Arquivo");

    const marca = await marcaDaSaida(null);
    expect(marca.nome).toBe("Marca Configurada na Tela");
    expect(marca.origens.nome).toBe("banco");
  });

  it("classe A (com organização) põe a marca da ORGANIZAÇÃO acima da instalação", async () => {
    const { marcaDaSaida } = await carregar();
    linhaDaInstalacao = { app_name: "Vendas Turbo", accent_hex: "#2563eb" };
    respostaDaOrganizacao = {
      data: { settings: { branding: { app_name: "Clínica Bem Viver" } } },
      error: null,
    };

    const marca = await marcaDaSaida("11111111-1111-4111-8111-111111111111");
    expect(marca.nome).toBe("Clínica Bem Viver");
    expect(marca.origens.nome).toBe("organizacao");
    expect(marca.origens.cor).toBe("banco");
  });

  it("organização sem marca própria herda a do revendedor, sem virar padrão", async () => {
    const { marcaDaSaida } = await carregar();
    linhaDaInstalacao = { app_name: "Vendas Turbo" };
    respostaDaOrganizacao = { data: { settings: {} }, error: null };

    const marca = await marcaDaSaida("11111111-1111-4111-8111-111111111111");
    expect(marca.nome).toBe("Vendas Turbo");
  });
});

describe("marcaDaSaida — o tema é CLARO, sempre", () => {
  it("devolve o accent do tema claro, não o do escuro", async () => {
    const { marcaDaSaida } = await carregar();
    const semente = "#2563eb";
    linhaDaInstalacao = { accent_hex: semente };

    const marca = await marcaDaSaida(null);

    const { derivarMarca } = await import("@/lib/branding/contraste");
    const derivada = derivarMarca(semente, REGUA_DO_PRODUTO);
    expect(marca.accent).toBe(derivada.claro.accent);
    expect(marca.accent).not.toBe(derivada.escuro.accent);
  });
});

describe("marcaDaSaida — NUNCA LANÇA", () => {

  it("banco fora do ar não derruba a saída — degrada para o padrão do produto", async () => {
    const { marcaDaSaida } = await carregar();
    clienteExplode = true;

    const marca = await marcaDaSaida("11111111-1111-4111-8111-111111111111");
    expect(marca.nome).toBe("DeskcommCRM");
    expect(marca.accent).toBe(ACCENT_DO_PRODUTO);
    expect(marca.accentFg).toBe(melhorFrenteSobre(ACCENT_DO_PRODUTO));
  });

  it("erro do PostgREST na leitura da organização não lança, e a marca de cima vale", async () => {
    const { marcaDaSaida } = await carregar();
    linhaDaInstalacao = { app_name: "Vendas Turbo" };
    respostaDaOrganizacao = { data: null, error: { code: "42P01", message: "relation missing" } };

    const marca = await marcaDaSaida("11111111-1111-4111-8111-111111111111");
    // Falha na camada de CIMA não apaga a de baixo: a marca do revendedor
    // continua valendo, que é o desfecho certo para o cliente dele.
    expect(marca.nome).toBe("Vendas Turbo");
  });

  it("jsonb corrompido em settings não lança", async () => {
    const { marcaDaSaida } = await carregar();
    // `settings` é jsonb livre: escrita manual, versão futura e migração pela
    // metade produzem qualquer uma destas formas.
    for (const settings of ["texto", 42, [], { branding: "isto era um objeto" }, null]) {
      respostaDaOrganizacao = { data: { settings }, error: null };
      const marca = await marcaDaSaida("11111111-1111-4111-8111-111111111111");
      expect(marca.nome).toBe("DeskcommCRM");
    }
  });

  it("hex inválido gravado no banco não lança, e a cor cai para a do produto", async () => {
    const { marcaDaSaida } = await carregar();
    respostaDaOrganizacao = {
      data: { settings: { branding: { app_name: "Acme", accent_hex: "azul-piscina" } } },
      error: null,
    };

    const marca = await marcaDaSaida("11111111-1111-4111-8111-111111111111");
    // Falhar fechado na AÇÃO (não pintar com lixo) e aberto na INFORMAÇÃO: o
    // nome, que é válido, continua valendo.
    expect(marca.nome).toBe("Acme");
    expect(marca.accent).toBe(ACCENT_DO_PRODUTO);
    expect(marca.origens.cor).toBe("padrao");
  });
});

describe("emailDeSuporte", () => {
  it("vazio quando ninguém configurou — para a tela não mostrar endereço nenhum", async () => {
    const original = process.env.SUPPORT_EMAIL;
    delete process.env.SUPPORT_EMAIL;
    const { emailDeSuporte } = await carregar();
    expect(await emailDeSuporte()).toBe("");
    if (original !== undefined) process.env.SUPPORT_EMAIL = original;
  });

  it("devolve o endereço do operador, sem espaço em volta", async () => {
    const original = process.env.SUPPORT_EMAIL;
    process.env.SUPPORT_EMAIL = "  ajuda@revenda.com.br  ";
    const { emailDeSuporte } = await carregar();
    expect(await emailDeSuporte()).toBe("ajuda@revenda.com.br");
    if (original === undefined) delete process.env.SUPPORT_EMAIL;
    else process.env.SUPPORT_EMAIL = original;
  });
});
