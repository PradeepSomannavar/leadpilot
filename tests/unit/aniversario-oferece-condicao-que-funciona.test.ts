import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import type { SupabaseClient } from "@supabase/supabase-js";

import { buildContext } from "@/lib/automation/engine";
import { evaluateConditions, resolveField } from "@/lib/automation/conditions";
import { ENTIDADE_ESPERADA_POR_GATILHO } from "@/lib/schemas/webhooks";
import type { EventRow } from "@/lib/event-log/dispatcher";

const ORG = "aaaaaaaa-0000-4000-8000-00000000000a";
const CONTATO = "dddddddd-0000-4000-8000-00000000000d";

/** A tag que separa "quem é cliente" de "quem é curioso" — o caso real. */
const TAG = "cliente";
const NOME = "Marisa Fontenelle";

/** A linha de `contacts` que o cron encontrou fazendo aniversário. */
const LINHA_DO_CONTATO = {
  id: CONTATO,
  organization_id: ORG,
  name: NOME,
  tags: [TAG, "vip"],
  birthdate: "1990-09-14",
  birthday_md: 914,
};

function cliente(linha: Record<string, unknown> | null): SupabaseClient {
  return {
    from: (tabela: string) => ({
      select: () => {
        const cadeia: Record<string, unknown> = {};
        for (const m of ["eq", "neq", "in", "is", "order", "limit"]) cadeia[m] = () => cadeia;
        cadeia.maybeSingle = async () => ({
          data: tabela === "contacts" ? linha : null,
          error: null,
        });
        return cadeia;
      },
    }),
  } as unknown as SupabaseClient;
}

const CRON = path.join(process.cwd(), "app/api/v1/cron/contact-birthdays/route.ts");

function entidadeQueOCronEmite(): string | null {
  const m = /p_entity_kind:\s*"([^"]+)"/.exec(readFileSync(CRON, "utf8"));
  return m === null ? null : m[1]!;
}

/** O `p_event_type` que o cron passa ao `emit_event`, pelo mesmo motivo. */
function gatilhoQueOCronEmite(): string | null {
  const m = /p_event_type:\s*"([^"]+)"/.exec(readFileSync(CRON, "utf8"));
  return m === null ? null : m[1]!;
}

function eventoDeAniversario(): EventRow {
  return {
    id: "11111111-0000-4000-8000-000000000001",
    organization_id: ORG,
    event_type: gatilhoQueOCronEmite(),
    entity_kind: entidadeQueOCronEmite(),
    entity_id: CONTATO,
    payload: { local_date: "2026-09-14" },
  } as unknown as EventRow;
}

/** Os campos que o `RuleEditor` oferece para o aniversário — lidos da fonte. */
function camposOferecidosParaOAniversario(): string[] {
  const fonte = readFileSync(
    path.join(process.cwd(), "app/app/webhooks/_components/RuleEditor.tsx"),
    "utf8",
  );
  // `"contact.birthday": CONTACT_FIELDS,` → descobre o nome da constante…
  const ligacao = /"contact\.birthday":\s*([A-Z_]+)\s*,/.exec(fonte);
  if (ligacao === null) return [];
  // …e lê os `value:` do bloco dessa constante.
  const bloco = new RegExp(`const ${ligacao[1]}: CuratedField\\[\\] = \\[([\\s\\S]*?)\\];`).exec(
    fonte,
  );
  if (bloco === null) return [];
  return [...bloco[1]!.matchAll(/value:\s*"([^"]+)"/g)].map((m) => m[1]!);
}

describe("o gatilho de aniversário não oferece condição decorativa", () => {
  it("o parser está vivo — controle positivo antes de qualquer conclusão", () => {
    const campos = camposOferecidosParaOAniversario();
    expect(
      campos.length,
      "não li campo nenhum do RuleEditor: a sonda está cega e todo verde abaixo é falso",
    ).toBeGreaterThan(0);
    expect(campos).toContain("contact.tags");
    expect(
      entidadeQueOCronEmite(),
      "não achei `p_entity_kind` no cron `contact-birthdays`: a sonda perdeu o emissor de vista",
    ).not.toBeNull();
    expect(
      gatilhoQueOCronEmite(),
      "não achei `p_event_type` no cron `contact-birthdays`: a sonda perdeu o emissor de vista",
    ).not.toBeNull();
  });

  it("⭐ o cron emite o gatilho que a tela deixa escolher", () => {
    expect(
      gatilhoQueOCronEmite(),
      "o cron emite um event_type que não está entre os gatilhos oferecidos: o evento nasce e nenhum handler o assina",
    ).toBe("contact.birthday");
  });

  it("⭐ o motor não descarta o evento: a entidade que o cron emite é a esperada", () => {
    // Se estes dois divergirem, nenhuma condição chega a ser avaliada — o motor
    // larga o evento antes disso, sem erro e sem log.
    expect(
      ENTIDADE_ESPERADA_POR_GATILHO["contact.birthday"],
      "o gatilho espera uma entidade diferente da que o cron `contact-birthdays` emite: a regra é salva, o aniversário chega, e o motor descarta o evento calado",
    ).toBe(eventoDeAniversario().entity_kind);
  });

  it("⭐ TODO campo oferecido para o aniversário chega a algum valor no contexto real", async () => {
    const contexto = await buildContext(cliente(LINHA_DO_CONTATO), eventoDeAniversario());

    const mortos = camposOferecidosParaOAniversario().filter(
      (campo) => resolveField(contexto, campo) === undefined,
    );

    expect(
      mortos,
      "o editor oferece, para o aniversário, campo que não existe no contexto que o motor monta: a condição é salva e nunca casa",
    ).toEqual([]);
  });

  it("⭐ 'Tags do contato contém cliente' CASA — é a condição do caso real", async () => {
    const contexto = await buildContext(cliente(LINHA_DO_CONTATO), eventoDeAniversario());

    expect(
      evaluateConditions([{ field: "contact.tags", op: "contains", value: TAG }], contexto),
      "a organização que quis parabenizar só quem é cliente escreveu uma regra que nunca dispara: a condição está na tela, foi salva, e o contexto do aniversário não tem as tags do contato",
    ).toBe(true);
  });

  it("⭐ 'Nome do contato contém …' CASA — o outro campo que a tela promete", async () => {
    const contexto = await buildContext(cliente(LINHA_DO_CONTATO), eventoDeAniversario());

    expect(
      evaluateConditions([{ field: "contact.name", op: "contains", value: "Fontenelle" }], contexto),
      "o nome do contato não chega ao contexto do aniversário: a condição que a tela oferece é decorativa",
    ).toBe(true);
  });

  it("a condição SEPARA — quem não tem a tag não passa (par de vacuidade)", async () => {
    // Sem este caso, um contexto em que tudo casasse por acaso deixaria os dois
    // ⭐ acima verdes provando nada.
    const contexto = await buildContext(cliente(LINHA_DO_CONTATO), eventoDeAniversario());

    expect(
      evaluateConditions([{ field: "contact.tags", op: "contains", value: "fornecedor" }], contexto),
      "a condição casa com qualquer tag: ela não filtra nada, e a régua dos casos acima não vale",
    ).toBe(false);
  });

  it("contato apagado entre o cron e o motor não derruba a avaliação", async () => {
    const contexto = await buildContext(cliente(null), eventoDeAniversario());

    expect(contexto.contact).toBeUndefined();
    expect(
      evaluateConditions([{ field: "contact.tags", op: "contains", value: TAG }], contexto),
    ).toBe(false);
  });
});
