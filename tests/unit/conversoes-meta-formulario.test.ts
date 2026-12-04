import { beforeEach, describe, expect, it, vi } from "vitest";

import { readAttribution } from "@/lib/conversoes/leitura-da-atribuicao";
import { estamparAtribuicaoDoContato } from "@/lib/leads/atribuicao-de-anuncio";
import { INTERNOS, transporteMeta } from "@/lib/plataformas-de-anuncio/meta/conversions";
import type { ConversaoOffline } from "@/lib/plataformas-de-anuncio/types";
import { extrairAtribuicaoDoInbound, mapInboundPayload } from "@/lib/webhooks/inbound";

const ORG = "11111111-1111-1111-1111-111111111111";
const LEAD = "22222222-2222-2222-2222-222222222222";
const CONTACT = "33333333-3333-3333-3333-333333333333";

const credential = { datasetId: "123456789012345", accessToken: "tok", testEventCode: null };

interface EventInWire {
  event_name: string;
  action_source: string;
  messaging_channel?: string;
  user_data: { ctwa_clid?: string; fbc?: string; fbp?: string; ph?: string[] };
  custom_data?: { value: number; currency: string };
}

const PHONE_DO_FORM = "+55 (11) 98888-7777";
const PHONE = "5511988887777";


function adminOfContact(contact: { phone_number: string; source_metadata: unknown }) {
  const functionObjectnativecode = {
    select: () => functionObjectnativecode,
    eq: () => functionObjectnativecode,
    maybeSingle: async () => ({ data: contact, error: null }),
  };
  return { from: () => functionObjectnativecode };
}


async function eventDoForm(payload: Record<string, unknown>): Promise<EventInWire> {


  const entry = mapInboundPayload(payload);
  const assignment = extrairAtribuicaoDoInbound(payload);
  expect(assignment).not.toBeNull();

  const rpc = vi.fn().mockResolvedValue({ error: null });
  await estamparAtribuicaoDoContato({ rpc } as never, ORG, CONTACT, assignment!);



  const metadata = (rpc.mock.calls[0]?.[1] as { p_metadata: Record<string, unknown> }).p_metadata;

  const reading = await readAttribution(
    adminOfContact({
      phone_number: `+${entry.phone ?? PHONE}`,
      source_metadata: metadata,
    }) as never,
    ORG,
    CONTACT,
  );
  expect(reading.temAtribuicao).toBe(true);
  if (!reading.temAtribuicao) throw new Error("sem atribuição");

  const conversion: ConversaoOffline = {
    organizationId: ORG,
    leadId: LEAD,
    evento: "Purchase",
    eventoId: `${LEAD}:Purchase`,
    ocorridoEm: new Date(),
    cliqueDeOrigem: reading.atribuicao.cliqueDeOrigem,
    identidadeDoNavegador: reading.atribuicao.identidadeDoNavegador,
    telefone: reading.atribuicao.telefone,
    valorCentavos: 497_00,
    moeda: "BRL",
  };

  const spy = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(new Response('{"events_received":1}', { status: 200 }));

  const result = await transporteMeta.enviar(credential, conversion);
  expect(result.tipo).toBe("ok");

  const init = spy.mock.calls[0]?.[1] as RequestInit;
  return (JSON.parse(String(init.body)) as { data: EventInWire[] }).data[0]!;
}

beforeEach(() => {
  vi.restoreAllMocks();
});

describe("the sale of the form lead leaves with the PAGE identity", () => {
  it("only `fbclid`: `system_generated` comes out, with `fbc` reassembled, without `ctwa_clid`", async () => {
    const ev = await eventDoForm({
      name: "Ana",
      phone: PHONE_DO_FORM,
      fbclid: "IwAR_FORMULARIO",
      utm_source: "facebook",
    });

    expect(ev.action_source).toBe("system_generated");
    expect(ev.messaging_channel).toBeUndefined();

    expect(ev.user_data.ctwa_clid).toBeUndefined();


    expect(ev.user_data.fbc).toMatch(/^fb\.1\.\d+\.IwAR_FORMULARIO$/);
    expect(ev.user_data.fbp).toBeUndefined();
    expect(ev.user_data.ph).toEqual([INTERNOS.hash(PHONE)]);
    expect(ev.custom_data).toEqual({ value: 497, currency: "BRL" });
  });

  it("only `fbc`: the value received goes in its entirety in the body, and not as `ctwa_clid`", async () => {
    const FBC = "fb.1.1770000000000.IwAR_FORMULARIO";
    const ev = await eventDoForm({
      name: "Ana",
      phone: PHONE_DO_FORM,
      fbc: FBC,
      utm_source: "facebook",
    });

    expect(ev.action_source).toBe("system_generated");
    expect(ev.user_data.ctwa_clid).toBeUndefined();
    expect(ev.user_data.fbc).toBe(FBC);
    expect(ev.user_data.ph).toEqual([INTERNOS.hash(PHONE)]);
  });

  it("with `fbc` and `fbp`, both identifiers go on the body", async () => {
    const ev = await eventDoForm({
      name: "Ana",
      phone: PHONE_DO_FORM,
      fbc: "fb.1.1770000000000.IwAR_FORMULARIO",
      fbp: "fb.1.1770000000000.987654321",
    });

    expect(ev.user_data.ctwa_clid).toBeUndefined();
    expect(ev.user_data.fbc).toBe("fb.1.1770000000000.IwAR_FORMULARIO");
    expect(ev.user_data.fbp).toBe("fb.1.1770000000000.987654321");
  });

  it("Google's `gclid` continues on its usual path — it doesn't become a page identity", async () => {
    const r = extrairAtribuicaoDoInbound({ gclid: "Cj0KCQjw-gclid", utm_source: "google" });
    expect(r).toMatchObject({ plataforma: "google_ads", sourceId: "Cj0KCQjw-gclid" });


    expect(r?.identidadeDoNavegador).toBeUndefined();
  });
});
