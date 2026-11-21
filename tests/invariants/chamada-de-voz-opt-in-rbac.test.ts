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

beforeAll(() => {
  seedGov();
  sql(`
    delete from public.org_voice_calls where organization_id = '${GOV_ORG}';
    insert into public.org_voice_calls (organization_id, enabled)
      values ('${GOV_ORG}', false);
  `);
});

describe("escrita em org_voice_calls exige admin", () => {
  for (const [rotulo, usuario] of [
    ["viewer", GOV_VIEWER],
    ["agent", GOV_AGENT_A],
    ["manager", GOV_MANAGER],
  ] as const) {
    it(`${rotulo} NÃO liga a chamada de voz da organização`, () => {
      const escritas = writeCountAs(
        usuario,
        `update public.org_voice_calls set enabled = true
           where organization_id = '${GOV_ORG}'`,
      );
      expect(
        escritas,
        `${rotulo} autorizou vincular um segundo aparelho ao número da empresa`,
      ).toBe(0);
    });

    it(`${rotulo} NÃO cria a linha por INSERT`, () => {
      const escritas = writeCountAs(
        usuario,
        `insert into public.org_voice_calls (organization_id, enabled)
           values ('${GOV_ORG}', true)
           on conflict (organization_id) do update set enabled = true`,
      );
      expect(escritas).toBe(0);
    });
  }

  it("admin liga", () => {
    const escritas = writeCountAs(
      GOV_ADMIN,
      `update public.org_voice_calls set enabled = true
         where organization_id = '${GOV_ORG}'`,
    );
    expect(escritas).toBe(1);
  });

  it("a leitura é org-flat: quem atende enxerga o estado", () => {
    expect(countAs(GOV_VIEWER, `select 1 from public.org_voice_calls where organization_id = '${GOV_ORG}'`)).toBe(1);
  });
});
