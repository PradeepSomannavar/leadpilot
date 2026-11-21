import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  configuracaoDoGoogle,
  invalidarCredencialDoGoogle,
} from "@/lib/agenda/google/config";
import { appDaMeta, invalidarAppDaMeta } from "@/lib/channels/meta/app";

/** O banco falso. O portão segura UMA leitura em voo; o sinal é conferido. */
const banco = vi.hoisted(() => ({
  linha: null as Record<string, unknown> | null,
  leituras: 0,
  sinalVisto: undefined as AbortSignal | undefined,
  portao: null as { liberar: () => void; esperar: Promise<void> } | null,
}));

async function selectComPortao(sinal: AbortSignal | undefined) {
  banco.sinalVisto = sinal;
  banco.leituras += 1;
  const capturada = banco.linha;
  if (banco.portao) await banco.portao.esperar;
  return { data: capturada, error: null };
}

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          abortSignal: (sinal: AbortSignal) => ({
            maybeSingle: () => selectComPortao(sinal),
          }),
        }),
      }),
    }),
  }),
}));

/** "Decifra" marcando o texto cifrado — o bastante para distinguir as versões. */
vi.mock("@/lib/webhooks/secrets", () => ({
  decryptWebhookSecret: async (_admin: unknown, cifrado: string) => `claro:${cifrado}`,
}));

interface Caminho {
  nome: string;
  /** A linha no banco ANTES da escrita. */
  antes: Record<string, unknown>;
  /** A linha no banco DEPOIS da escrita — o que tem de aparecer. */
  depois: Record<string, unknown>;
  /** O que quem chama lê, reduzido ao campo que a escrita muda. */
  ler: () => Promise<string | null>;
  invalidar: () => void;
  /** O que a leitura em voo, presa no portão, devolve. */
  velho: string;
  /** O que a leitura seguinte, já com a guarda, devolve. */
  novo: string;
}

const CAMINHOS: Caminho[] = [
  {
    nome: "credencial do Google Agenda (lib/agenda/google/config.ts)",
    antes: { client_id: "id-velho", client_secret_encrypted: "cif-velho" },
    depois: { client_id: "id-novo", client_secret_encrypted: "cif-novo" },
    ler: async () => (await configuracaoDoGoogle("https://crm.exemplo.com"))?.clientId ?? null,
    invalidar: invalidarCredencialDoGoogle,
    velho: "id-velho",
    novo: "id-novo",
  },
  {
    nome: "app da Meta (lib/channels/meta/app.ts)",
    antes: { app_secret_encrypted: "cif-segredo-velho", verify_token_encrypted: "cif-token-velho" },
    depois: { app_secret_encrypted: "cif-segredo-novo", verify_token_encrypted: "cif-token-novo" },
    ler: async () => (await appDaMeta()).appSecret,
    invalidar: invalidarAppDaMeta,
    velho: "claro:cif-segredo-velho",
    novo: "claro:cif-segredo-novo",
  },
];

beforeEach(() => {
  banco.linha = null;
  banco.leituras = 0;
  banco.sinalVisto = undefined;
  banco.portao = null;
  // Isolamento pela porta do PRODUTO (o memo mora no `globalThis`, que o
  // `resetModules` não limpa), não apagando a chave do `globalThis` na mão.
  invalidarCredencialDoGoogle();
  invalidarAppDaMeta();
});

afterEach(() => {
  banco.portao = null;
});

describe.each(CAMINHOS)("guarda de geração — $nome", (caminho) => {
  it("CONTROLE: o dublê segura a leitura em voo — a consulta sai ANTES do portão", async () => {
    // Sem este caso, o caso da corrida passaria verde com um dublê que nunca
    // segura leitura nenhuma, e nenhuma corrida teria sido reproduzida.
    banco.linha = caminho.antes;
    let liberar!: () => void;
    banco.portao = { liberar: () => {}, esperar: new Promise<void>((r) => (liberar = r)) };
    const emVoo = caminho.ler();
    expect(
      banco.leituras,
      "a consulta tem de ter SAÍDO ao banco antes de travar no portão",
    ).toBe(1);
    liberar();
    await emVoo;
  });

  it("a consulta continua levando `signal` — a linha do abortSignal não saiu", async () => {
    banco.linha = caminho.antes;
    expect(await caminho.ler()).toBe(caminho.velho);
    expect(banco.sinalVisto, "o select precisa levar um AbortSignal").toBeInstanceOf(
      AbortSignal,
    );
  });

  it("a leitura em voo NÃO reinstala o valor velho no memo", async () => {
    banco.linha = caminho.antes;

    // 1. Um render começa com o memo vazio: a 1ª leitura vai ao banco e trava
    //    no portão, ainda com a linha de ANTES da escrita.
    let liberar!: () => void;
    banco.portao = { liberar: () => {}, esperar: new Promise<void>((r) => (liberar = r)) };
    const emVoo = caminho.ler();
    expect(banco.leituras, "controle: a leitura em voo saiu ao banco").toBe(1);

    // 2. No meio dela, a escrita grava e invalida — a ordem de toda rota e
    //    server action que grava estas credenciais.
    banco.linha = caminho.depois;
    caminho.invalidar();

    liberar();
    expect(
      await emVoo,
      "controle: a leitura em voo tem mesmo de voltar com o valor velho",
    ).toBe(caminho.velho);

    banco.portao = null;
    const leiturasAntes = banco.leituras;
    const depois = await caminho.ler();
    expect(
      banco.leituras,
      "a leitura seguinte tem de ir ao banco — o memo não pode ter sido reinstalado",
    ).toBeGreaterThan(leiturasAntes);
    expect(depois, "a leitura seguinte tem de enxergar a escrita").toBe(caminho.novo);
  });

  it("CONTROLE: sem escrita no meio, a 2ª leitura continua vindo do memo", async () => {
    banco.linha = caminho.antes;
    const primeira = await caminho.ler();
    const leiturasDepoisDaPrimeira = banco.leituras;
    expect(leiturasDepoisDaPrimeira, "a primeira leitura tem de ter ido ao banco").toBe(1);
    const segunda = await caminho.ler();
    expect(banco.leituras, "a segunda leitura tem de vir do memo").toBe(
      leiturasDepoisDaPrimeira,
    );
    expect(segunda).toBe(primeira);
  });
});
