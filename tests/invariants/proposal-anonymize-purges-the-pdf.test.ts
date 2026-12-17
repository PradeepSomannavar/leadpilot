import { beforeAll, describe, expect, it } from "vitest";

import { GOV_ORG, seedGov, sql } from "./gov-helpers";

const TARGET = "cccccccc-3333-4000-8000-000000004771";
const NEIGHBOR = "cccccccc-3333-4000-8000-000000004772";
const P_TARGET = "cccccccc-9999-4000-8000-000000004771";
const P_TARGET_V_2 = "cccccccc-9999-4000-8000-000000004773";
const P_NEIGHBOR = "cccccccc-9999-4000-8000-000000004772";
const P_PATH_ALHEIO = "cccccccc-9999-4000-8000-000000004774";
const PATH_OF_OTHER_ORG = "dddddddd-0000-4000-8000-000000000001/p.pdf";
const NAME = "Joana Prudente Ramos";

function queue(path: string): string {
  return sql(`
    select count(*) from public.storage_redaction_queue
     where bucket = 'propostas' and object_path = '${path}' and status = 'pending';
  `);
}

function residuo(proposal: string): string {
  return sql(`
    select concat_ws(',',
      case when pdf_path is not null then 'pdf_path' end,
      case when rendered_snapshot::text ilike '%Joana%' then 'rendered_snapshot' end,
      case when secoes_editadas::text ilike '%Joana%' then 'secoes_editadas' end,
      case when destinatario_nome ilike '%Joana%' then 'destinatario_nome' end)
      from public.crm_proposals where id = '${proposal}';
  `);
}

beforeAll(() => {
  seedGov();
  sql(`
    delete from public.storage_redaction_queue where bucket = 'propostas' and (object_path like '${GOV_ORG}/%' or object_path = '${PATH_OF_OTHER_ORG}');
    delete from public.crm_proposals where id in ('${P_TARGET}', '${P_TARGET_V_2}', '${P_NEIGHBOR}', '${P_PATH_ALHEIO}');
    delete from public.contacts where id in ('${TARGET}', '${NEIGHBOR}');
    insert into public.contacts (id, organization_id, name, display_name)
      values ('${TARGET}', '${GOV_ORG}', '${NAME}', '${NAME}'),
             ('${NEIGHBOR}', '${GOV_ORG}', '${NAME}', '${NAME}');
    insert into public.crm_proposals
      (id, organization_id, contact_id, titulo, status, numero, ano, versao, destinatario_nome, pdf_path, rendered_snapshot, secoes_editadas)
    values
      ('${P_TARGET}', '${GOV_ORG}', '${TARGET}', 'v1', 'substituida', 4771, 2026, 1, '${NAME}',
        '${GOV_ORG}/${P_TARGET}.pdf', '{"secoes":[{"texto":"Prezada ${NAME}"}]}'::jsonb, '{"abertura":"Olá ${NAME}"}'::jsonb),
      ('${P_TARGET_V_2}', '${GOV_ORG}', '${TARGET}', 'v2', 'enviada', 4771, 2026, 2, '${NAME}',
        '${GOV_ORG}/${P_TARGET_V_2}.pdf', '{"secoes":[{"texto":"Prezada ${NAME}"}]}'::jsonb, null),
      ('${P_NEIGHBOR}', '${GOV_ORG}', '${NEIGHBOR}', 'vizinho', 'enviada', 4772, 2026, 1, '${NAME}',
        '${GOV_ORG}/${P_NEIGHBOR}.pdf', '{"secoes":[{"texto":"Prezada ${NAME}"}]}'::jsonb, null),
      -- caminho gravado apontando para OUTRA organização (a sessão já não
      -- consegue gravar isso — 0464 —, mas o expurgo não confia nisso)
      ('${P_PATH_ALHEIO}', '${GOV_ORG}', '${TARGET}', 'alheio', 'rascunho', null, null, 1, '${NAME}',
        '${PATH_OF_OTHER_ORG}', null, null);
  `);
});

describe("anonymizing the contact purges the PDF of the proposal", () => {
  it("BEFORE: the name is on the document and nothing is in the queue (positive control)", () => {
    expect(residuo(P_TARGET)).toBe("pdf_path,rendered_snapshot,secoes_editadas,destinatario_nome");
    expect(queue(`${GOV_ORG}/${P_TARGET}.pdf`)).toBe("0");
  });

  it("⭐ the PDF of EVERY version enters the queue of the proposals bucket and the text of the document leaves", () => {
    sql(`select public.fn_lgpd_cascade_redact_contact('${GOV_ORG}', '${TARGET}', null);`);
    expect(queue(`${GOV_ORG}/${P_TARGET}.pdf`)).toBe("1");
    expect(queue(`${GOV_ORG}/${P_TARGET_V_2}.pdf`)).toBe("1");
    expect(residuo(P_TARGET)).toBe("");
    expect(residuo(P_TARGET_V_2)).toBe("");
  });

  it("purge never reaches a file outside the organization folder", () => {
    expect(queue(PATH_OF_OTHER_ORG)).toBe("0");
  });

  it("the proposal from another contact remains intact", () => {
    expect(queue(`${GOV_ORG}/${P_NEIGHBOR}.pdf`)).toBe("0");
    expect(residuo(P_NEIGHBOR)).toBe("pdf_path,rendered_snapshot,destinatario_nome");
  });
});
