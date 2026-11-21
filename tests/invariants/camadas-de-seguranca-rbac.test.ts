import { beforeAll, describe, expect, it } from "vitest";

import {
  GOV_ADMIN,
  GOV_AGENT_A,
  GOV_MANAGER,
  GOV_ORG,
  GOV_VIEWER,
  countAs,
  seedGov,
  sql,
  writeCountAs,
} from "./gov-helpers";

/** Uma linha para exercitar UPDATE; o INSERT é exercitado em outra camada. */
const CAMADA_EXISTENTE = "jailbreak";
const CAMADA_NOVA = "promessa_semantica";
/** Nome fora do vocabulário real, só para o caso do admin não colidir com os demais. */
const CAMADA_SO_DO_ADMIN = "sonda_do_invariante";

beforeAll(() => {
  seedGov();
  sql(`
    delete from public.org_guardrail_layers where organization_id = '${GOV_ORG}';
    insert into public.org_guardrail_layers (organization_id, layer, enabled)
      values ('${GOV_ORG}', '${CAMADA_EXISTENTE}', true);
  `);
});

describe("escrita em org_guardrail_layers exige admin", () => {
  for (const [rotulo, usuario] of [
    ["viewer", GOV_VIEWER],
    ["agent", GOV_AGENT_A],
    ["manager", GOV_MANAGER],
  ] as const) {
    it(`${rotulo} NÃO desliga uma camada já escolhida`, () => {
      const escritas = writeCountAs(
        usuario,
        `update public.org_guardrail_layers set enabled = false
           where organization_id = '${GOV_ORG}' and layer = '${CAMADA_EXISTENTE}'`,
      );
      expect(escritas).toBe(0);
    });

    it(`${rotulo} NÃO cria escolha para uma camada sem linha`, () => {
      const escritas = writeCountAs(
        usuario,
        `insert into public.org_guardrail_layers (organization_id, layer, enabled)
           values ('${GOV_ORG}', '${CAMADA_NOVA}', false)`,
      );
      expect(escritas).toBe(0);
    });
  }

  it("admin ESCREVE — guarda de vacuidade da suíte", () => {
    // Sem este caso, uma policy que barra TODO MUNDO passaria em todos os de cima e
    // deixaria a tela de segurança sem efeito nenhum para quem tem direito a ela.
    const atualizadas = writeCountAs(
      GOV_ADMIN,
      `update public.org_guardrail_layers set enabled = false
         where organization_id = '${GOV_ORG}' and layer = '${CAMADA_EXISTENTE}'`,
    );
    expect(atualizadas).toBe(1);

    const inseridas = writeCountAs(
      GOV_ADMIN,
      `insert into public.org_guardrail_layers (organization_id, layer, enabled)
         values ('${GOV_ORG}', '${CAMADA_SO_DO_ADMIN}', false)`,
    );
    expect(inseridas).toBe(1);
  });

  it("o valor barrado NÃO mudou no banco — contar 0 escrita não é o mesmo que não escrever", () => {
    const comoAdmin = sql(`
      select enabled from public.org_guardrail_layers
        where organization_id = '${GOV_ORG}' and layer = '${CAMADA_EXISTENTE}';
    `).trim();
    expect(comoAdmin).toBe("f");
  });
});

describe("leitura é org-flat, e isso é escolha declarada", () => {
  it("membro de papel baixo LÊ a configuração", () => {
    expect(
      countAs(
        GOV_VIEWER,
        `select count(*) from public.org_guardrail_layers where organization_id = '${GOV_ORG}';`,
      ),
    ).toBeGreaterThan(0);
  });
});

describe("a anon key não alcança a tabela", () => {
  it("`anon` não tem privilégio nenhum — o revoke da 0142 está no baseline", () => {
    const privilegios = sql(`
      select coalesce(string_agg(privilege_type, ',' order by privilege_type), 'NENHUM')
        from information_schema.role_table_grants
       where table_schema = 'public'
         and table_name = 'org_guardrail_layers'
         and grantee = 'anon';
    `).trim();
    expect(privilegios).toBe("NENHUM");
  });

  it("mas `authenticated` CONTINUA com privilégio — a rota usa client de sessão", () => {
    const privilegios = sql(`
      select coalesce(string_agg(distinct privilege_type, ',' order by privilege_type), 'NENHUM')
        from information_schema.role_table_grants
       where table_schema = 'public'
         and table_name = 'org_guardrail_layers'
         and grantee = 'authenticated';
    `).trim();
    expect(privilegios).toContain("SELECT");
    expect(privilegios).toContain("UPDATE");
  });
});
