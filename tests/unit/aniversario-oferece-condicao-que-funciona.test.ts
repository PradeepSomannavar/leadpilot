import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import type { SupabaseClient } from "@supabase/supabase-js";

import { buildContext } from "@/lib/automation/engine";
import { evaluateConditions, resolveField } from "@/lib/automation/conditions";
import { ENTIDADE_ESPERADA_POR_GATILHO } from "@/lib/schemas/webhooks";
import type { EventRow } from "@/lib/event-log/dispatcher";

const ORG = "aaaaaaaa-0000-4000-8000-00000000000a";
const CONTACT = "dddddddd-0000-4000-8000-00000000000d";


const TAG = "cliente";
const NAME = "Marisa Fontenelle";


const ROW_OF_CONTACT = {
  id: CONTACT,
  organization_id: ORG,
  name: NAME,
  tags: [TAG, "vip"],
  birthdate: "1990-09-14",
  birthday_md: 914,
};

function customer(row: Record<string, unknown> | null): SupabaseClient {
  return {
    from: (table: string) => ({
      select: () => {
        const chain: Record<string, unknown> = {};
        for (const m of ["eq", "neq", "in", "is", "order", "limit"]) chain[m] = () => chain;
        chain.maybeSingle = async () => ({
          data: table === "contacts" ? row : null,
          error: null,
        });
        return chain;
      },
    }),
  } as unknown as SupabaseClient;
}

const CRON = path.join(process.cwd(), "app/api/v1/cron/contact-birthdays/route.ts");

function entityThatCronEmits(): string | null {
  const m = /p_entity_kind:\s*"([^"]+)"/.exec(readFileSync(CRON, "utf8"));
  return m === null ? null : m[1]!;
}


function triggerThatCronEmits(): string | null {
  const m = /p_event_type:\s*"([^"]+)"/.exec(readFileSync(CRON, "utf8"));
  return m === null ? null : m[1]!;
}

function eventOfAnniversary(): EventRow {
  return {
    id: "11111111-0000-4000-8000-000000000001",
    organization_id: ORG,
    event_type: triggerThatCronEmits(),
    entity_kind: entityThatCronEmits(),
    entity_id: CONTACT,
    payload: { local_date: "2026-09-14" },
  } as unknown as EventRow;
}


function fieldsOfferedToAnniversary(): string[] {
  const source = readFileSync(
    path.join(process.cwd(), "app/app/webhooks/_components/RuleEditor.tsx"),
    "utf8",
  );

  const call = /"contact\.birthday":\s*([A-Z_]+)\s*,/.exec(source);
  if (call === null) return [];

  const block = new RegExp(`const ${call[1]}: CuratedField\\[\\] = \\[([\\s\\S]*?)\\];`).exec(
    source,
  );
  if (block === null) return [];
  return [...block[1]!.matchAll(/value:\s*"([^"]+)"/g)].map((m) => m[1]!);
}

describe("birthday trigger does not offer decorative condition", () => {
  it("the parser is alive — positive control before any conclusions", () => {
    const fields = fieldsOfferedToAnniversary();
    expect(
      fields.length,
      "não li campo nenhum do RuleEditor: a sonda está cega e todo verde abaixo é falso",
    ).toBeGreaterThan(0);
    expect(fields).toContain("contact.tags");
    expect(
      entityThatCronEmits(),
      "não achei `p_entity_kind` no cron `contact-birthdays`: a sonda perdeu o emissor de vista",
    ).not.toBeNull();
    expect(
      triggerThatCronEmits(),
      "não achei `p_event_type` no cron `contact-birthdays`: a sonda perdeu o emissor de vista",
    ).not.toBeNull();
  });

  it("⭐ Cron emits the trigger that the screen lets you choose", () => {
    expect(
      triggerThatCronEmits(),
      "o cron emite um event_type que não está entre os gatilhos oferecidos: o evento nasce e nenhum handler o assina",
    ).toBe("contact.birthday");
  });

  it("⭐ the engine does not discard the event: the entity that cron emits is the expected one", () => {


    expect(
      ENTIDADE_ESPERADA_POR_GATILHO["contact.birthday"],
      "o gatilho espera uma entidade diferente da que o cron `contact-birthdays` emite: a regra é salva, o aniversário chega, e o motor descarta o evento calado",
    ).toBe(eventOfAnniversary().entity_kind);
  });

  it("⭐ EVERY field offered for the birthday reaches some value in real context", async () => {
    const context = await buildContext(customer(ROW_OF_CONTACT), eventOfAnniversary());

    const mortos = fieldsOfferedToAnniversary().filter(
      (field) => resolveField(context, field) === undefined,
    );

    expect(
      mortos,
      "o editor oferece, para o aniversário, campo que não existe no contexto que o motor monta: a condição é salva e nunca casa",
    ).toEqual([]);
  });

  it("⭐ 'Contact tags contain customer' HOME — is the condition of the real case", async () => {
    const context = await buildContext(customer(ROW_OF_CONTACT), eventOfAnniversary());

    expect(
      evaluateConditions([{ field: "contact.tags", op: "contains", value: TAG }], context),
      "a organização que quis parabenizar só quem é cliente escreveu uma regra que nunca dispara: a condição está na tela, foi salva, e o contexto do aniversário não tem as tags do contato",
    ).toBe(true);
  });

  it("⭐ 'Contact name contains...' HOME — the other field the screen promises", async () => {
    const context = await buildContext(customer(ROW_OF_CONTACT), eventOfAnniversary());

    expect(
      evaluateConditions([{ field: "contact.name", op: "contains", value: "Fontenelle" }], context),
      "o nome do contato não chega ao contexto do aniversário: a condição que a tela oferece é decorativa",
    ).toBe(true);
  });

  it("the SEPARATE condition — whoever does not have the tag does not pass (empty pair)", async () => {


    const context = await buildContext(customer(ROW_OF_CONTACT), eventOfAnniversary());

    expect(
      evaluateConditions([{ field: "contact.tags", op: "contains", value: "fornecedor" }], context),
      "a condição casa com qualquer tag: ela não filtra nada, e a régua dos casos acima não vale",
    ).toBe(false);
  });

  it("Deleted contact between cron and engine does not drop the rating", async () => {
    const context = await buildContext(customer(null), eventOfAnniversary());

    expect(context.contact).toBeUndefined();
    expect(
      evaluateConditions([{ field: "contact.tags", op: "contains", value: TAG }], context),
    ).toBe(false);
  });
});
