import { describe, expect, it } from "vitest";

import type { ContatoDoAparelho } from "@/lib/channels";
import { canonicalPhoneBR } from "@/lib/channels/phone-variants";

import { synchronizePhoneAddressBook, type AddressBookDependencies } from "./agenda-do-celular";

const ORG = "22222222-2222-4222-8222-222222222222";
const USER = "11111111-1111-4111-8111-111111111111";
const PHONE_OF_CALENDAR = "+553188887777";
const PHONE_CANONICAL = canonicalPhoneBR(PHONE_OF_CALENDAR);

function contactOfCalendar(): ContatoDoAparelho {
  return {
    id: `${PHONE_OF_CALENDAR.slice(1)}@c.us`,
    name: "Ana Souza",
    pushname: null,
    isMyContact: true,
    isWAContact: true,
    isMe: false,
  };
}

function depsOfCalendar(options: { apagados?: string[]; erroDaPergunta?: string } = {}) {
  const upserts: Array<{ telefone: string }> = [];
  const audits: Array<{ metadata?: Record<string, unknown> }> = [];
  const deps = {
    listarPagina: async () => [contactOfCalendar()],
    telefonesExistentes: async () => new Set<string>(),
    upsertContato: async ({ telefone: phone }: { telefone: string }) => {
      upserts.push({ telefone: phone });
      return `contato-${upserts.length}`;
    },
    titularesApagados: async () =>
      options.erroDaPergunta
        ? { apagados: new Set<string>(), erro: options.erroDaPergunta }
        : { apagados: new Set((options.apagados ?? []).map(canonicalPhoneBR)) },
    emitirContatoCriado: async () => undefined,
    marcarOrigem: async () => undefined,
    gravarNomeDaAgenda: async () => undefined,
    audit: async (entry: unknown) => {
      audits.push(entry as { metadata?: Record<string, unknown> });
    },
  } as AddressBookDependencies;
  return { deps, upserts, audits };
}

async function sync(deps: AddressBookDependencies) {
  return synchronizePhoneAddressBook(deps, {
    organizationId: ORG,
    session: "s1",
    actorUserId: USER,
    requestId: "req-lgpd",
  });
}

describe("Mobile address book and a holder erased by request", () => {
  it("An erased holder creates no record and counts as ignored", async () => {
    const { deps, upserts, audits } = depsOfCalendar({ apagados: [PHONE_CANONICAL] });

    const summary = await sync(deps);

    expect(upserts).toEqual([]);
    expect(summary.importados).toBe(0);
    expect(summary.ignorados).toBe(1);
    expect(summary.erros).toBe(0);
    expect(audits.at(-1)?.metadata).toMatchObject({ importados: 0, ignorados: 1 });
  });

  it("The marker matches both number spellings", async () => {
    const { deps, upserts } = depsOfCalendar({ apagados: [PHONE_CANONICAL] });

    await sync(deps);

    expect(upserts).toEqual([]);
  });

  it("Failed lookup fails closed and creates nothing", async () => {
    const { deps, upserts } = depsOfCalendar({ erroDaPergunta: "rpc indisponível" });

    await expect(sync(deps)).rejects.toThrow(/titular_apagado/);
    expect(upserts).toEqual([]);
  });

  it("Control: a nonerased holder follows normal record creation", async () => {
    const { deps, upserts } = depsOfCalendar({ apagados: [] });

    const summaryLocal = await sync(deps);

    expect(upserts).toEqual([{ telefone: PHONE_OF_CALENDAR }]);
    expect(summaryLocal.importados).toBe(1);
    expect(summaryLocal.ignorados).toBe(0);
  });
});
