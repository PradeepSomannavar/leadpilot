import { beforeAll, describe, expect, it } from "vitest";

import { GOV_ADMIN, GOV_MANAGER, GOV_ORG, GOV_VIEWER, seedGov, sql } from "./gov-helpers";

const CRED_READING = "eeeeeeee-3333-4000-8000-000000000001";

function seedCredential(): void {
  sql(`
    insert into public.ai_provider_credentials
      (id, organization_id, provider, label, api_key_encrypted, api_key_iv, api_key_tag, api_key_last4)
      values ('${CRED_READING}', '${GOV_ORG}', 'anthropic', 'Chave da leitura',
              '\\x01'::bytea, '\\x02'::bytea, '\\x03'::bytea, '4242')
      on conflict do nothing;
  `);
}


function reads(userId: string, select: string): string | null {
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
  seedCredential();
});

describe("0207 — AI credentials list is readable by non-admin", () => {
  it("⭐ manager READS the safe view — his screen stops coming up empty", () => {
    const output = reads(
      GOV_MANAGER,
      `select label from public.ai_provider_credentials_safe where id = '${CRED_READING}';`,
    );

    expect(
      output,
      "o manager foi barrado ou filtrado para zero linhas — a tela /app/ai/credentials responde 200 com [] e ele conclui que não há credencial cadastrada",
    ).not.toBeNull();
    expect(String(output)).toContain("Chave da leitura");
  });

  it("viewer also READS at the bank — the policy is per organization, without a paper gate; It's the screen that blocks the viewer", () => {
    const output = reads(
      GOV_VIEWER,
      `select label from public.ai_provider_credentials_safe where id = '${CRED_READING}';`,
    );
    expect(output).not.toBeNull();
    expect(String(output)).toContain("Chave da leitura");
  });

  it("POSITIVE CONTROL: admin continues reading (the policy did not break those who were already reading)", () => {
    const output = reads(
      GOV_ADMIN,
      `select label from public.ai_provider_credentials_safe where id = '${CRED_READING}';`,
    );
    expect(output).not.toBeNull();
  });
});

describe("0207 — and reopening the READING does not reopen the SECRET", () => {
  it("⭐ manager DOES NOT reach api_key_encrypted", () => {
    expect(
      reads(
        GOV_MANAGER,
        `select api_key_encrypted from public.ai_provider_credentials where id = '${CRED_READING}';`,
      ),
      "o manager alcançou a coluna do segredo — o grant por coluna da 0150 foi desfeito",
    ).toBeNull();
  });

  it("⭐ neither the iv nor the tag", () => {
    expect(
      reads(GOV_MANAGER, `select api_key_iv from public.ai_provider_credentials where id = '${CRED_READING}';`),
    ).toBeNull();
    expect(
      reads(GOV_MANAGER, `select api_key_tag from public.ai_provider_credentials where id = '${CRED_READING}';`),
    ).toBeNull();
  });

  it("manager continues WITHOUT writing — 0150 was still right in this half", () => {
    const output = reads(
      GOV_MANAGER,
      `delete from public.ai_provider_credentials where id = '${CRED_READING}' returning id;`,
    );
    expect(
      String(output ?? "").includes(CRED_READING),
      "o manager apagou uma credencial — a policy de escrita da 0150 foi desfeita junto",
    ).toBe(false);



    const stillThere = sql(
      `select label from public.ai_provider_credentials where id = '${CRED_READING}';`,
    );
    expect(String(stillThere)).toContain("Chave da leitura");
  });
});
