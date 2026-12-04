import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  destinoDoAvisoEhDeMembroDaEquipe,
  ehContatoDoNumeroInterno,
  ehNumeroInternoDeAviso,
  lerNumeroInternoDeAviso,
  limparCacheDoNumeroInterno,
} from "@/lib/escalacao/numero-interno-de-aviso";
import { consumirComResultado } from "@/lib/escalacao/resposta-whatsapp-ao-caso";

const ORG = "11111111-1111-4111-8111-111111111111";
const ORG_NEIGHBOR = "22222222-2222-4222-8222-222222222222";
const SESSION = "33333333-3333-4333-8333-333333333333";
const CONTACT = "44444444-4444-4444-8444-444444444444";
const CASE = "02920000-5555-4000-8000-000000000001";


const NUMBER_OF_MEMBER = "+5531998887777";

const NUMBER_OF_MEMBER_WITHOUT_NOVE = "+553198887777";

const NUMBER_OF_CUSTOMER = "+5531977776666";

const mocks = vi.hoisted(() => ({
  send: vi.fn(async () => ({ externalId: "sent-ack" })),
  decide: vi.fn(async () => ({ liberado: true as const })),
  register: vi.fn(async () => undefined),
  config: vi.fn(async () => true),
  resolve: vi.fn(async () => ({ to: "+5531998887777" })),
  audit: vi.fn(async () => undefined),
}));

vi.mock("@/lib/audit", () => ({ audit: mocks.audit }));
vi.mock("@/lib/escalacao/aviso-ao-suporte.handler", () => ({
  criarTransporteDoAviso: async () => ({
    configurado: mocks.config,
    resolveDestino: mocks.resolve,
    envia: mocks.send,
  }),
}));
vi.mock("@/lib/agent-engine/pacing/ledger-supabase", () => ({
  createChannelPacing: async () => ({ decide: mocks.decide, registraEnvio: mocks.register }),
}));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

function dbOfNotice(options: {
  modo?: "fixo" | "responsavel" | null;
  destino?: string;
  whatsapps?: Array<string | null>;
  membrosAtivos?: boolean;
  enabled?: boolean;
}) {
  const destination = options.destino ?? NUMBER_OF_MEMBER;
  const readings: string[] = [];

  const filters: Array<[string, string, unknown]> = [];
  const rpc = vi.fn(async (name: string) => ({
    data: name === "fn_responder_caso_por_whatsapp" ? "accepted" : null,
    error: null,
  }));

  const from = vi.fn((table: string) => {
    readings.push(table);
    const answer = () => {
      if (table === "config_aviso_de_caso") {
        return {
          data: {
            telefone_destino: destination,
            destino_jid: null,
            resposta_whatsapp_habilitada: options.enabled ?? true,
            channel_session_id: SESSION,
            destino_modo: options.modo === undefined ? "fixo" : options.modo,
          },
          error: null,
        };
      }
      if (table === "user_organizations") {
        if (options.membrosAtivos === false) return { data: [], error: null };
        return { data: (options.whatsapps ?? []).map((w) => ({ whatsapp_e164: w })), error: null };
      }
      if (table === "contacts") {

        return { data: { phone_number: destination, wa_lid: null }, error: null };
      }
      return { data: null, error: null };
    };
    const builder: Record<string, unknown> = {};
    builder.select = () => builder;
    builder.eq = (column: string, value: unknown) => {
      filters.push([table, column, value]);
      return builder;
    };
    builder.is = () => builder;
    builder.not = () => builder;
    builder.update = () => builder;
    builder.maybeSingle = async () => answer();

    builder.then = (resolves: (x: unknown) => unknown, reject?: (e: unknown) => unknown) =>
      Promise.resolve(answer()).then(resolves, reject);
    return builder;
  });

  return { rpc, from, db: { rpc, from } as unknown as SupabaseClient, leituras: readings, filtros: filters };
}

function entry(text: string | null, direction: "inbound" | "outbound" = "inbound") {
  return {
    organizationId: ORG,
    channelSessionId: SESSION,
    identidade: { kind: "phone" as const, phone: NUMBER_OF_MEMBER, lid: null },
    direction: direction,
    texto: text,
    externalId: "msg-1",
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  limparCacheDoNumeroInterno();
  mocks.decide.mockResolvedValue({ liberado: true });
});

describe("destinationOfNoticeEhOfTeamMember — the pure rule", () => {
  const base = { destino: NUMBER_OF_MEMBER, jid: null };

  it("person responsible + destination on the member's WhatsApp ⇒ the number is NOT internal", () => {
    expect(
      destinoDoAvisoEhDeMembroDaEquipe({
        ...base,
        destinoModo: "responsavel",
        whatsappsDaEquipe: [NUMBER_OF_MEMBER],
      }),
    ).toBe(true);
  });

  it("matches the OTHER spelling of the ninth digit — the same person, two records", () => {


    expect(
      destinoDoAvisoEhDeMembroDaEquipe({
        ...base,
        destino: NUMBER_OF_MEMBER_WITHOUT_NOVE,
        destinoModo: "responsavel",
        whatsappsDaEquipe: [NUMBER_OF_MEMBER],
      }),
    ).toBe(true);
  });

  it("in `fixo` the company number remains internal — the exception is in the responsible mode", () => {


    expect(
      destinoDoAvisoEhDeMembroDaEquipe({
        ...base,
        destinoModo: "fixo",
        whatsappsDaEquipe: [NUMBER_OF_MEMBER],
      }),
    ).toBe(false);
    expect(
      destinoDoAvisoEhDeMembroDaEquipe({ ...base, whatsappsDaEquipe: [NUMBER_OF_MEMBER] }),
    ).toBe(false);
  });

  it("destiny that belongs to no one on the team remains internal", () => {
    expect(
      destinoDoAvisoEhDeMembroDaEquipe({
        ...base,
        destino: NUMBER_OF_CUSTOMER,
        destinoModo: "responsavel",
        whatsappsDaEquipe: [NUMBER_OF_MEMBER],
      }),
    ).toBe(false);
  });

  it("the unread list (null) is no exception for anyone", () => {
    expect(
      destinoDoAvisoEhDeMembroDaEquipe({
        ...base,
        destinoModo: "responsavel",
        whatsappsDaEquipe: null,
      }),
    ).toBe(false);
  });
});

describe("readNumeroInternalOfAviso — what hot reading carries", () => {
  it("in `responsavel` reads the team's mode and WhatsApps", async () => {
    const { db } = dbOfNotice({ modo: "responsavel", whatsapps: [NUMBER_OF_MEMBER, null] });
    const cfg = await lerNumeroInternoDeAviso(db, ORG);
    expect(cfg.destinoModo).toBe("responsavel");
    expect(cfg.whatsappsDaEquipe).toEqual([NUMBER_OF_MEMBER]);
  });

  it("in `fixo` DO NOT consult the team — anyone who has never chosen the new mode does not pay for the reading", async () => {
    const { db, leituras: readings } = dbOfNotice({ modo: "fixo", whatsapps: [NUMBER_OF_MEMBER] });
    await lerNumeroInternoDeAviso(db, ORG);
    expect(readings).not.toContain("user_organizations");
  });

  it("reading continues by organization: both queries filter by the org of the person asking", async () => {
    const { db, leituras: readings, filtros: filters } = dbOfNotice({ modo: "responsavel", whatsapps: [NUMBER_OF_MEMBER] });
    await lerNumeroInternoDeAviso(db, ORG_NEIGHBOR);
    expect(readings).toEqual(["config_aviso_de_caso", "user_organizations"]);
    for (const table of ["config_aviso_de_caso", "user_organizations"]) {
      expect(filters).toContainEqual([table, "organization_id", ORG_NEIGHBOR]);
    }
    expect(filters.filter(([, column, value]) => column === "organization_id" && value !== ORG_NEIGHBOR)).toEqual([]);
  });

  it("failure to read members DOES NOT create exception: target remains internal", async () => {
    const builder = {
      select: () => builder,
      eq: () => builder,
      is: () => builder,
      not: () => builder,
      maybeSingle: async () => ({
        data: {
          telefone_destino: NUMBER_OF_MEMBER,
          destino_jid: null,
          resposta_whatsapp_habilitada: true,
          channel_session_id: SESSION,
          destino_modo: "responsavel",
        },
        error: null,
      }),
      then: (resolves: (x: unknown) => unknown) =>
        Promise.resolve({ data: null, error: { message: "boom" } }).then(resolves),
    };
    const db = { from: () => builder } as unknown as SupabaseClient;
    expect(
      await ehNumeroInternoDeAviso(db, ORG, { kind: "phone", phone: NUMBER_OF_MEMBER, lid: null }),
    ).toBe(true);
  });
});

describe("ehContatoDoNumeroInterno — the seat belt", () => {
  it("responsible + member destination ⇒ NOT internal number", async () => {
    const { db } = dbOfNotice({ modo: "responsavel", whatsapps: [NUMBER_OF_MEMBER] });
    expect(await ehContatoDoNumeroInterno(db, ORG, CONTACT)).toBe(false);
  });

  it("responsible + common customer destination ⇒ remains internal", async () => {
    const { db } = dbOfNotice({
      modo: "responsavel",
      destino: NUMBER_OF_CUSTOMER,
      whatsapps: [NUMBER_OF_MEMBER],
    });
    expect(await ehContatoDoNumeroInterno(db, ORG, CONTACT)).toBe(true);
  });

  it("`fixo` with the duty number ⇒ remains internal, as today", async () => {
    const { db } = dbOfNotice({ modo: "fixo", whatsapps: [NUMBER_OF_MEMBER] });
    expect(await ehContatoDoNumeroInterno(db, ORG, CONTACT)).toBe(true);
  });
});

describe("consumeWithResult — what ingestion does to the message", () => {
  it("common member number message is NOT consumed: it enters as a customer", async () => {
    const { db } = dbOfNotice({ modo: "responsavel", whatsapps: [NUMBER_OF_MEMBER] });
    const result = await consumirComResultado(db, entry("oi, preciso remarcar minha viagem"));
    expect(result).toEqual({ consumed: false, result: null });
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("common customer who is the target of the notice remains cut off", async () => {
    const { db } = dbOfNotice({
      modo: "responsavel",
      destino: NUMBER_OF_CUSTOMER,
      whatsapps: [NUMBER_OF_MEMBER],
    });
    const result = await consumirComResultado(
      db,
      {
        ...entry("bom dia"),
        identidade: { kind: "phone", phone: NUMBER_OF_CUSTOMER, lid: null },
      },
    );
    expect(result).toEqual({ consumed: true, result: null });
  });

  it("`fixo`: the duty number remains cut off, even with it on the member list", async () => {
    const { db } = dbOfNotice({ modo: "fixo", whatsapps: [NUMBER_OF_MEMBER] });
    expect(await consumirComResultado(db, entry("ok"))).toEqual({
      consumed: true,
      result: null,
    });
  });

  it("`RESPONDER` of member number remains case response", async () => {
    const { db } = dbOfNotice({ modo: "responsavel", whatsapps: [NUMBER_OF_MEMBER] });
    const result = await consumirComResultado(db, entry(`RESPONDER ${CASE} resolvido`));
    expect(result).toEqual({ consumed: true, result: "accepted" });
    expect(mocks.send).toHaveBeenCalledTimes(1);
  });

  it("the sending ECHO remains cut off — the warning does not create a conversation with itself", async () => {
    const { db } = dbOfNotice({ modo: "responsavel", whatsapps: [NUMBER_OF_MEMBER] });
    const result = await consumirComResultado(db, entry("aviso de caso", "outbound"));
    expect(result).toEqual({ consumed: true, result: null });
  });

  it("the team without numbers makes no exception", async () => {
    const { db } = dbOfNotice({ modo: "responsavel", whatsapps: [] });
    expect(await consumirComResultado(db, entry("bom dia"))).toEqual({
      consumed: true,
      result: null,
    });
  });
});
