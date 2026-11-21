import { beforeAll, describe, expect, it } from "vitest";

import { GOV_ADMIN, GOV_MANAGER, GOV_ORG, GOV_VIEWER, seedGov, sql } from "./gov-helpers";

const CRED_LEITURA = "eeeeeeee-3333-4000-8000-000000000001";

function seedCredencial(): void {
  sql(`
    insert into public.ai_provider_credentials
      (id, organization_id, provider, label, api_key_encrypted, api_key_iv, api_key_tag, api_key_last4)
      values ('${CRED_LEITURA}', '${GOV_ORG}', 'anthropic', 'Chave da leitura',
              '\\x01'::bytea, '\\x02'::bytea, '\\x03'::bytea, '4242')
      on conflict do nothing;
  `);
}

/** Roda um SELECT como `authenticated` e devolve a primeira coluna, ou null se foi barrado. */
function leComo(userId: string, select: string): string | null {
  try {
    return sql(`
      set role authenticated;
      select set_config('request.jwt.claims', '{"sub":"${userId}"}', false);
      ${select}
    `);
  } catch {
    return null;
  }
}

beforeAll(() => {
  seedGov();
  seedCredencial();
});

describe("0207 — a lista de credenciais de IA é legível por quem não é admin", () => {
  it("⭐ manager LÊ a view segura — a tela dele deixa de vir vazia", () => {
    const saida = leComo(
      GOV_MANAGER,
      `select label from public.ai_provider_credentials_safe where id = '${CRED_LEITURA}';`,
    );

    expect(
      saida,
      "o manager foi barrado ou filtrado para zero linhas — a tela /app/ai/credentials responde 200 com [] e ele conclui que não há credencial cadastrada",
    ).not.toBeNull();
    expect(String(saida)).toContain("Chave da leitura");
  });

  it("viewer também LÊ no banco — a policy é por organização, sem gate de papel; quem barra o viewer é a tela", () => {
    const saida = leComo(
      GOV_VIEWER,
      `select label from public.ai_provider_credentials_safe where id = '${CRED_LEITURA}';`,
    );
    expect(saida).not.toBeNull();
    expect(String(saida)).toContain("Chave da leitura");
  });

  it("CONTROLE POSITIVO: admin continua lendo (a policy não quebrou quem já lia)", () => {
    const saida = leComo(
      GOV_ADMIN,
      `select label from public.ai_provider_credentials_safe where id = '${CRED_LEITURA}';`,
    );
    expect(saida).not.toBeNull();
  });
});

describe("0207 — e reabrir a LEITURA não reabre o SEGREDO", () => {
  it("⭐ manager NÃO alcança api_key_encrypted", () => {
    expect(
      leComo(
        GOV_MANAGER,
        `select api_key_encrypted from public.ai_provider_credentials where id = '${CRED_LEITURA}';`,
      ),
      "o manager alcançou a coluna do segredo — o grant por coluna da 0150 foi desfeito",
    ).toBeNull();
  });

  it("⭐ nem o iv, nem a tag", () => {
    expect(
      leComo(GOV_MANAGER, `select api_key_iv from public.ai_provider_credentials where id = '${CRED_LEITURA}';`),
    ).toBeNull();
    expect(
      leComo(GOV_MANAGER, `select api_key_tag from public.ai_provider_credentials where id = '${CRED_LEITURA}';`),
    ).toBeNull();
  });

  it("manager continua SEM escrever — a 0150 seguia certa nessa metade", () => {
    const saida = leComo(
      GOV_MANAGER,
      `delete from public.ai_provider_credentials where id = '${CRED_LEITURA}' returning id;`,
    );
    expect(
      String(saida ?? "").includes(CRED_LEITURA),
      "o manager apagou uma credencial — a policy de escrita da 0150 foi desfeita junto",
    ).toBe(false);

    // CONTROLE POSITIVO: a linha continua lá. Sem ele, um `returning` vazio por
    // a fixture nunca ter existido leria como "a proteção funcionou".
    const aindaExiste = sql(
      `select label from public.ai_provider_credentials where id = '${CRED_LEITURA}';`,
    );
    expect(String(aindaExiste)).toContain("Chave da leitura");
  });
});
