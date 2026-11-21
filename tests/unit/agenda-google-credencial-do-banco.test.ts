import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ORIGINAL = { ...process.env };

/** O que o dublê do banco devolve — trocado caso a caso. */
let linhaDoBanco: { client_id: string | null; client_secret_encrypted: string | null } | null = null;
let erroDaLeitura: { code: string; message: string } | null = null;
/** O que a decifra devolve. `null` = falhou. */
let decifrado: string | null = null;

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          abortSignal: () => ({
            maybeSingle: async () => ({ data: linhaDoBanco, error: erroDaLeitura }),
          }),
        }),
      }),
    }),
  }),
}));

vi.mock("@/lib/webhooks/secrets", () => ({
  decryptWebhookSecret: async () => decifrado,
}));

const NO_ENV = {
  GOOGLE_CALENDAR_CLIENT_ID: "do-env.apps.googleusercontent.com",
  GOOGLE_CALENDAR_CLIENT_SECRET: "GOCSPX-do-env",
  NEXT_PUBLIC_APP_URL: "https://crm.exemplo",
};

async function importarComEnv(vars: Record<string, string>) {
  vi.resetModules();
  for (const [k, v] of Object.entries(vars)) process.env[k] = v;
  const mod = await import("@/lib/agenda/google/config");
  mod.invalidarCredencialDoGoogle();
  return mod;
}

beforeEach(() => {
  linhaDoBanco = null;
  erroDaLeitura = null;
  decifrado = null;
  process.env.GOOGLE_CALENDAR_CLIENT_ID = "";
  process.env.GOOGLE_CALENDAR_CLIENT_SECRET = "";
});

afterEach(() => {
  process.env = { ...ORIGINAL };
  vi.resetModules();
});

describe("configuracaoDoGoogle: banco primeiro, .env como piso", () => {
  it("o que está no BANCO vence o que está no .env", () => {
    // A propriedade nº 1. Sem ela, quem cadastra pela tela numa instalação que
    // já tem o par no `.env` não vê efeito nenhum e conclui que a tela não salva.
    linhaDoBanco = { client_id: "do-banco.apps.googleusercontent.com", client_secret_encrypted: "\\xCIFRADO" };
    decifrado = "GOCSPX-do-banco";
    return importarComEnv(NO_ENV).then(async ({ configuracaoDoGoogle }) => {
      const app = await configuracaoDoGoogle();
      expect(app?.clientId).toBe("do-banco.apps.googleusercontent.com");
      expect(app?.clientSecret).toBe("GOCSPX-do-banco");
    });
  });

  it("sem linha no banco, vale o .env — é o piso de rollback", async () => {
    linhaDoBanco = null;
    const { configuracaoDoGoogle } = await importarComEnv(NO_ENV);
    const app = await configuracaoDoGoogle();
    expect(app?.clientId).toBe("do-env.apps.googleusercontent.com");
    expect(app?.clientSecret).toBe("GOCSPX-do-env");
  });

  it("tabela inexistente (clone sem a 0201) NÃO derruba a Agenda", async () => {
    erroDaLeitura = { code: "42P01", message: 'relation "platform_google_oauth" does not exist' };
    const { configuracaoDoGoogle } = await importarComEnv(NO_ENV);
    const app = await configuracaoDoGoogle();
    expect(app?.clientId).toBe("do-env.apps.googleusercontent.com");
  });

  it("decifra que falha cai para o .env INTEIRO — as fontes não se misturam", async () => {
    linhaDoBanco = { client_id: "do-banco.apps.googleusercontent.com", client_secret_encrypted: "\\xCORROMPIDO" };
    decifrado = null;
    const { configuracaoDoGoogle } = await importarComEnv(NO_ENV);
    const app = await configuracaoDoGoogle();
    expect(app?.clientId, "misturou o client_id do banco com o segredo do .env").toBe(
      "do-env.apps.googleusercontent.com",
    );
    expect(app?.clientSecret).toBe("GOCSPX-do-env");
  });

  it("banco com client_id e SEM segredo não conta como configurado", async () => {
    // Meia credencial é indistinguível de nenhuma para o Google, e usá-la faria
    // a tela dizer "conectado" e o fluxo quebrar no consentimento.
    linhaDoBanco = { client_id: "so-o-id.apps.googleusercontent.com", client_secret_encrypted: null };
    const { configuracaoDoGoogle, googleEstaConfigurado } = await importarComEnv({
      ...NO_ENV,
      GOOGLE_CALENDAR_CLIENT_ID: "",
      GOOGLE_CALENDAR_CLIENT_SECRET: "",
    });
    expect(await configuracaoDoGoogle()).toBeNull();
    expect(await googleEstaConfigurado()).toBe(false);
  });
});

describe("faltaParaConectarOGoogle: só reclama quando as DUAS fontes estão vazias", () => {
  it("com credencial no BANCO, não manda ninguém editar o .env", async () => {
    linhaDoBanco = { client_id: "do-banco.apps.googleusercontent.com", client_secret_encrypted: "\\xCIFRADO" };
    decifrado = "GOCSPX-do-banco";
    const { faltaParaConectarOGoogle } = await importarComEnv({
      NEXT_PUBLIC_APP_URL: "https://crm.exemplo",
      GOOGLE_CALENDAR_CLIENT_ID: "",
      GOOGLE_CALENDAR_CLIENT_SECRET: "",
    });
    expect(await faltaParaConectarOGoogle()).toEqual([]);
  });

  it("sem nenhuma das duas fontes, diz os nomes das variáveis", async () => {
    const { faltaParaConectarOGoogle } = await importarComEnv({
      NEXT_PUBLIC_APP_URL: "https://crm.exemplo",
      GOOGLE_CALENDAR_CLIENT_ID: "",
      GOOGLE_CALENDAR_CLIENT_SECRET: "",
    });
    expect(await faltaParaConectarOGoogle()).toEqual([
      "GOOGLE_CALENDAR_CLIENT_ID",
      "GOOGLE_CALENDAR_CLIENT_SECRET",
    ]);
  });
});
