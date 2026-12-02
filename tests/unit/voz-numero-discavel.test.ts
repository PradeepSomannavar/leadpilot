import { describe, expect, it, vi } from "vitest";

const transport = vi.hoisted(() => ({ cliente: null as unknown }));
vi.mock("@/lib/waha/client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getWahaClient: () => transport.cliente,
}));

import { wahaAdapter } from "@/lib/channels/adapters/waha";
import type { ChannelAdapter } from "@/lib/channels";
import type { WahaClient } from "@/lib/waha/client";
import { phoneJidDigitsFromCheckResult } from "@/lib/waha/resolve-contact-whatsapp-id";
import { resolverNumeroDiscavel } from "@/lib/voice/numero-discavel";

const ORG = "11111111-1111-4111-8111-111111111111";
const ANSWER_MEASUREMENT = { numberExists: true, chatId: "553198966398@c.us" };

type Session = { provider: string; waha_session_name?: string | null; meta_phone_number_id?: string | null; zernio_account_id?: string | null };

function supabaseWith(sessions: Session[]) {
  const filters: Array<[string, unknown]> = [];
  const chain: Record<string, unknown> = {};
  chain.select = () => chain;
  chain.limit = () => chain;
  chain.eq = (c: string, v: unknown) => (filters.push([c, v]), chain);
  chain.is = (c: string, v: unknown) => (filters.push([c, v]), chain);
  chain.in = (c: string, v: unknown) => (filters.push([c, v]), chain);
  chain.then = (ok: (r: unknown) => unknown) => ok({ data: sessions, error: null });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { db: { from: () => chain } as any, filtros: filters };
}

const SESSION_OF_MESSAGE: Session = { provider: "waha", waha_session_name: "org_988371bf_8a08b2" };


function channel(responde?: (phone: string) => Promise<string | null>, configured = true) {
  const questions: Array<{ sessionRef: string; phone: string }> = [];
  const adapter = {
    isConfigured: () => configured,
    ...(responde
      ? {
          resolveRegisteredPhone: vi.fn(async (i: { sessionRef: string; phone: string }) => {
            questions.push({ sessionRef: i.sessionRef, phone: i.phone });
            return responde(i.phone);
          }),
        }
      : {}),
  } as unknown as ChannelAdapter;
  return { adapter, perguntas: questions };
}

describe("phoneJidDigitsFromCheckResult — only PHONE address can be used to call", () => {
  it("c.us and s.whatsapp.net become digits; the device suffix comes out", () => {
    expect(phoneJidDigitsFromCheckResult(ANSWER_MEASUREMENT)).toBe("553198966398");
    expect(
      phoneJidDigitsFromCheckResult({ numberExists: true, chatId: "553198966398:12@s.whatsapp.net" }),
    ).toBe("553198966398");
  });

  it("@lid alone is NOT useful: WaCalls would transform the digits of the lid into a non-existent phone number", () => {
    expect(phoneJidDigitsFromCheckResult({ numberExists: true, chatId: "59782320914646@lid" })).toBeNull();
  });

  it("with lid in chatId and phone in pn, it's worth the pn", () => {
    expect(
      phoneJidDigitsFromCheckResult({
        numberExists: true,
        chatId: "59782320914646@lid",
        pn: "553198966398@c.us",
      }),
    ).toBe("553198966398");
  });

  it("number that does not exist returns nothing", () => {
    expect(phoneJidDigitsFromCheckResult({ numberExists: false, chatId: "553198966398@c.us" })).toBeNull();
  });
});

describe("resolveNumberDiscavel — via the channel port", () => {
  it("the measured case: registration WITH the ninth, channel responds WITHOUT — dials the channel", async () => {
    const { db, filtros: filters } = supabaseWith([SESSION_OF_MESSAGE]);
    const { adapter, perguntas: questions } = channel(async () => "553198966398");

    const r = await resolverNumeroDiscavel(db, ORG, "+5531998966398", { adapterDe: () => adapter });

    expect(r).toEqual({ digitos: "553198966398", fonte: "whatsapp" });

    expect(questions).toEqual([{ sessionRef: "org_988371bf_8a08b2", phone: "+5531998966398" }]);

    expect(filters).toEqual(
      expect.arrayContaining([
        ["organization_id", ORG],
        ["status", "WORKING"],
        ["archived_at", null],
      ]),
    );
    expect(filters.find(([c]) => c === "provider")?.[1]).not.toContain("wacalls");
  });

  it("channel that does not know how to respond is skipped; the next one who knows answers", async () => {
    const { db } = supabaseWith([
      { provider: "meta_cloud", meta_phone_number_id: "123" },
      SESSION_OF_MESSAGE,
    ]);
    const mudo = channel();
    const sabe = channel(async () => "553198966398");
    const r = await resolverNumeroDiscavel(db, ORG, "+5531998966398", {
      adapterDe: (provider) => (provider === "meta_cloud" ? mudo.adapter : sabe.adapter),
    });
    expect(r.digitos).toBe("553198966398");
  });

  it("No standing messaging session, dial registration without asking anyone", async () => {
    const { db } = supabaseWith([]);
    const { adapter, perguntas: questions } = channel(async () => "553198966398");
    const r = await resolverNumeroDiscavel(db, ORG, "+5531998966398", { adapterDe: () => adapter });
    expect(r).toEqual({ digitos: "5531998966398", fonte: "cadastro" });
    expect(questions).toEqual([]);
  });

  it("channel not configured, which fails or does not know the number falls into the register", async () => {
    const { db } = supabaseWith([SESSION_OF_MESSAGE]);
    for (const { adapter } of [
      channel(async () => "553198966398", false),
      channel(async () => {
        throw new Error("transporte_500");
      }),
      channel(async () => null),
    ]) {
      expect(await resolverNumeroDiscavel(db, ORG, "+5531998966398", { adapterDe: () => adapter })).toEqual({
        digitos: "5531998966398",
        fonte: "cadastro",
      });
    }
  });

  it("channel that accepts and does not respond does not hold the call beyond the deadline", async () => {


    const { db } = supabaseWith([SESSION_OF_MESSAGE]);
    const { adapter } = channel(() => new Promise(() => undefined));
    const start = Date.now();
    const r = await resolverNumeroDiscavel(db, ORG, "+5531998966398", { adapterDe: () => adapter, prazoMs: 50 });
    expect(r).toEqual({ digitos: "5531998966398", fonte: "cadastro" });
    expect(Date.now() - start).toBeLessThan(2_000);
  });
});

describe("the adapter asks the transport for both spellings", () => {
  it("returns the phone JID that the transport registered — the measured response", async () => {
    const questions: string[] = [];
    transport.cliente = {
      checkContactExists: vi.fn(async (s: string, digits: string) => {
        questions.push(digits);
        return digits === "553198966398" ? ANSWER_MEASUREMENT : { numberExists: false };
      }),
    } as unknown as WahaClient;
    const r = await wahaAdapter.resolveRegisteredPhone!({
      organizationId: ORG,
      sessionRef: "sessao",
      phone: "+5531998966398",
    });
    expect(questions).toEqual(["5531998966398", "553198966398"]);
    expect(r).toBe("553198966398");
  });

  it("@lid alone doesn't work, and absent transport responds to null", async () => {
    transport.cliente = {
      checkContactExists: vi.fn(async () => ({ numberExists: true, chatId: "59782320914646@lid" })),
    } as unknown as WahaClient;
    expect(
      await wahaAdapter.resolveRegisteredPhone!({ organizationId: ORG, sessionRef: "s", phone: "+5531998966398" }),
    ).toBeNull();
    transport.cliente = null;
    expect(
      await wahaAdapter.resolveRegisteredPhone!({ organizationId: ORG, sessionRef: "s", phone: "+5531998966398" }),
    ).toBeNull();
  });
});
