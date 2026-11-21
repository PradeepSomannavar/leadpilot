import { execFileSync } from "node:child_process";

import { beforeAll, describe, expect, it } from "vitest";

import {
  aplicarDiagnostico,
  autoriaDoAgente,
  CHAVES_DO_DIAGNOSTICO,
} from "@/lib/contacts/diagnostico-do-contato";

const container = process.env.TEST_DB_CONTAINER;
if (!container) throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db`");
const containerName: string = container;

function sql(script: string): string {
  return execFileSync(
    "docker",
    [
      "exec", "-i", containerName, "psql", "-U", "postgres", "-d", "postgres",
      "-v", "ON_ERROR_STOP=1", "-tA", "-f", "-",
    ],
    { input: script, encoding: "utf8" },
  ).trim();
}

const ORG = "0206cf00-0000-4000-8000-00000000000a";
const VIA_CASCATA = "0206cf00-2222-4000-8000-000000000001";
const VIA_ROTA = "0206cf00-2222-4000-8000-000000000002";
const VIZINHO = "0206cf00-2222-4000-8000-000000000003";
const COM_DIAGNOSTICO = "0206cf00-2222-4000-8000-000000000004";

/** O diagnóstico completo, montado pelo esquema central, ao lado de um link. */
const DIAGNOSTICO = aplicarDiagnostico(
  { link_site: "exemplo.com.br" },
  { segmento: "", cnpj: "", resumo: "", oferta: "", observacoes: "" },
  {
    segmento: "Clínica odontológica",
    cnpj: "11.222.333/0001-81",
    resumo: "Agenda com buracos às terças.",
    oferta: "Lembrete de consulta pelo WhatsApp.",
    observacoes: "A dona atende à tarde.",
  },
  autoriaDoAgente("0206cf00-3333-4000-8000-000000000001"),
);

/** O que um operador de clínica escreve num campo chamado "documento". */
const CPF = "529.982.247-25";

beforeAll(() => {
  sql(`
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${ORG}', 'lgpd-campos-0206', 'LGPD Campos', 'LGPD Campos')
      on conflict (id) do nothing;
    insert into public.contacts (id, organization_id, name, custom_fields) values
      ('${VIA_CASCATA}', '${ORG}', 'Maria Silva',  '{"documento":"${CPF}","convenio":"Unimed"}'::jsonb),
      ('${VIA_ROTA}',    '${ORG}', 'Joao Pereira', '{"documento":"${CPF}","convenio":"Unimed"}'::jsonb),
      ('${VIZINHO}',     '${ORG}', 'Ana Souza',    '{"documento":"${CPF}","convenio":"Unimed"}'::jsonb),
      ('${COM_DIAGNOSTICO}', '${ORG}', 'Clínica Sorriso', '${JSON.stringify(DIAGNOSTICO).replace(/'/g, "''")}'::jsonb)
      on conflict (id) do nothing;
  `);
});

function campos(contato: string): string {
  return sql(`select custom_fields::text from public.contacts where id = '${contato}';`);
}

describe("a anonimização alcança contacts.custom_fields", () => {
  it("ANTES: o documento está legível nos três (controle positivo)", () => {
    // Sem isto, uma fixture que não gravou nada deixaria todo o resto verde por
    // não haver o que apagar.
    for (const c of [VIA_CASCATA, VIA_ROTA, VIZINHO]) {
      expect(campos(c)).toContain(CPF);
    }
  });

  it("⭐ pelo CASCADE: anonimizar limpa os campos personalizados", () => {
    sql(`select public.fn_lgpd_cascade_redact_contact('${ORG}', '${VIA_CASCATA}', gen_random_uuid());`);
    expect(campos(VIA_CASCATA)).toBe("{}");
    // E o resto da anonimização aconteceu — senão o `{}` poderia vir de a
    // função ter abortado antes de fazer qualquer coisa.
    expect(
      sql(`select is_anonymized::text from public.contacts where id = '${VIA_CASCATA}';`),
    ).toBe("true");
  });

  it("⭐ pela ROTA DIRETA: o mesmo UPDATE de /api/v1/lgpd/anonymize também limpa", () => {
    sql(`
      update public.contacts set
        name = null,
        display_name = 'Contato Anonimizado #0206',
        email = null,
        phone_number = null,
        cpf_encrypted = null,
        cpf_hash = null,
        birthdate = null,
        is_anonymized = true,
        anonymized_at = now(),
        updated_at = now()
      where id = '${VIA_ROTA}';
    `);
    expect(campos(VIA_ROTA)).toBe("{}");
  });

  it("⭐ o diagnóstico da empresa (todas as chaves do esquema) some na anonimização", () => {
    // Controle positivo: todas as chaves do esquema estão gravadas antes.
    const antes = JSON.parse(campos(COM_DIAGNOSTICO)) as Record<string, unknown>;
    for (const chave of Object.values(CHAVES_DO_DIAGNOSTICO)) {
      expect(antes, `a fixture não gravou ${chave}`).toHaveProperty(chave);
    }
    sql(`select public.fn_lgpd_cascade_redact_contact('${ORG}', '${COM_DIAGNOSTICO}', gen_random_uuid());`);
    expect(campos(COM_DIAGNOSTICO)).toBe("{}");
  });

  it("edição normal PRESERVA os campos — o gatilho não é um apagador geral", () => {
    // Sem este caso, `new.custom_fields := '{}'` sem a cláusula `when` ficaria
    // verde acima e apagaria o dado de todo contato salvo pela tela.
    sql(`update public.contacts set name = 'Ana Souza Lima' where id = '${VIZINHO}';`);
    expect(campos(VIZINHO)).toContain(CPF);
  });

  it("anonimizar um contato não toca no campo do vizinho", () => {
    expect(campos(VIZINHO)).toContain("Unimed");
  });

  it("a coluna recusa valor que não é objeto", () => {
    // O CHECK existe para que o TypeScript possa tratar a coluna como
    // `Record<string, unknown>` sem conferir a cada leitura.
    expect(() =>
      sql(`update public.contacts set custom_fields = '[]'::jsonb where id = '${VIZINHO}';`),
    ).toThrow();
  });
});
