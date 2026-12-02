import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  configuracaoDoGoogle,
  invalidarCredencialDoGoogle,
} from "@/lib/agenda/google/config";
import { appDaMeta, invalidarAppDaMeta } from "@/lib/channels/meta/app";


const database = vi.hoisted(() => ({
  linha: null as Record<string, unknown> | null,
  leituras: 0,
  sinalVisto: undefined as AbortSignal | undefined,
  portao: null as { liberar: () => void; esperar: Promise<void> } | null,
}));

async function selectWithPortao(sign: AbortSignal | undefined) {
  database.sinalVisto = sign;
  database.leituras += 1;
  const capturada = database.linha;
  if (database.portao) await database.portao.esperar;
  return { data: capturada, error: null };
}

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          abortSignal: (sign: AbortSignal) => ({
            maybeSingle: () => selectWithPortao(sign),
          }),
        }),
      }),
    }),
  }),
}));


vi.mock("@/lib/webhooks/secrets", () => ({
  decryptWebhookSecret: async (admin: unknown, encrypted: string) => `claro:${encrypted}`,
}));

interface Path {
  nome: string;

  antes: Record<string, unknown>;

  depois: Record<string, unknown>;

  ler: () => Promise<string | null>;
  invalidar: () => void;

  velho: string;

  novo: string;
}

const PATHS: Path[] = [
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
  database.linha = null;
  database.leituras = 0;
  database.sinalVisto = undefined;
  database.portao = null;


  invalidarCredencialDoGoogle();
  invalidarAppDaMeta();
});

afterEach(() => {
  database.portao = null;
});

describe.each(PATHS)("generation guard — $name", (path) => {
  it("CONTROL: the stuntman holds the reading in flight — the consultation leaves BEFORE the gate", async () => {


    database.linha = path.antes;
    let release!: () => void;
    database.portao = { liberar: () => {}, esperar: new Promise<void>((r) => (release = r)) };
    const inVoo = path.ler();
    expect(
      database.leituras,
      "a consulta tem de ter SAÍDO ao banco antes de travar no portão",
    ).toBe(1);
    release();
    await inVoo;
  });

  it("the query continues to take `signal` — the abortSignal line did not exit", async () => {
    database.linha = path.antes;
    expect(await path.ler()).toBe(path.velho);
    expect(database.sinalVisto, "o select precisa levar um AbortSignal").toBeInstanceOf(
      AbortSignal,
    );
  });

  it("in-flight reading does NOT reinstate the old value in the memo", async () => {
    database.linha = path.antes;



    let release!: () => void;
    database.portao = { liberar: () => {}, esperar: new Promise<void>((r) => (release = r)) };
    const inVoo = path.ler();
    expect(database.leituras, "controle: a leitura em voo saiu ao banco").toBe(1);



    database.linha = path.depois;
    path.invalidar();

    release();
    expect(
      await inVoo,
      "controle: a leitura em voo tem mesmo de voltar com o valor velho",
    ).toBe(path.velho);

    database.portao = null;
    const readingsBefore = database.leituras;
    const after = await path.ler();
    expect(
      database.leituras,
      "a leitura seguinte tem de ir ao banco — o memo não pode ter sido reinstalado",
    ).toBeGreaterThan(readingsBefore);
    expect(after, "a leitura seguinte tem de enxergar a escrita").toBe(path.novo);
  });

  it("CONTROL: without writing in the middle, the 2nd reading continues to come from the memo", async () => {
    database.linha = path.antes;
    const first = await path.ler();
    const readingsAfterOfFirst = database.leituras;
    expect(readingsAfterOfFirst, "a primeira leitura tem de ter ido ao banco").toBe(1);
    const second = await path.ler();
    expect(database.leituras, "a segunda leitura tem de vir do memo").toBe(
      readingsAfterOfFirst,
    );
    expect(second).toBe(first);
  });
});
