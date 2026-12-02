import { describe, expect, it } from "vitest";

import { contaDoEventoZernio, inboundPayloadBelongsToSession } from "@/lib/channels/inbound";

const OF_SESSION = "acc_sintetica_desta_sessao";
const OTHER_DO_SPACE = "acc_sintetica_de_outro_numero";


function database(accountOfSession: string | null, error = false) {
  const questions: string[] = [];
  const chain: Record<string, unknown> = {};
  for (const m of ["select", "eq"])
    chain[m] = (...a: unknown[]) => {
      questions.push(`${m}:${a.join("=")}`);
      return chain;
    };
  chain.maybeSingle = async () =>
    error
      ? { data: null, error: { message: "timeout" } }
      : { data: { zernio_account_id: accountOfSession }, error: null };
  return { admin: { from: () => chain } as never, perguntas: questions };
}

const entry = (body: Record<string, unknown> | string, provider = "zernio") =>
  ({
    session: { id: "s1", organization_id: "o1", provider },
    rawBody: typeof body === "string" ? body : JSON.stringify(body),
    headers: new Headers(),
    secret: "x",
  }) as never;

describe("the intermediary provider's WhatsApp only accepts events from YOUR account", () => {
  it("event from ANOTHER account from the same space is declined — the measured case", async () => {
    const { admin } = database(OF_SESSION);
    expect(
      await inboundPayloadBelongsToSession(
        admin,
        entry({ event: "message.sent", account: { id: OTHER_DO_SPACE } }),
      ),
    ).toBe(false);
  });

  it("account's own event passes — in the three places where the provider puts the account", async () => {
    for (const body of [
      { account: { id: OF_SESSION } },
      { account: { accountId: OF_SESSION } },
      { accountId: OF_SESSION },
    ]) {
      const { admin } = database(OF_SESSION);
      expect(await inboundPayloadBelongsToSession(admin, entry(body)), JSON.stringify(body)).toBe(
        true,
      );
    }
  });

  it("session account is read from bank with organization filter", async () => {
    const { admin, perguntas: questions } = database(OF_SESSION);
    await inboundPayloadBelongsToSession(admin, entry({ account: { id: OF_SESSION } }));
    expect(questions).toContain("eq:organization_id=o1");
    expect(questions).toContain("eq:id=s1");
  });

  it("NO account event passes — refusing it would blind the watchman to `account.disconnected`", async () => {
    const { admin, perguntas: questions } = database(OF_SESSION);
    expect(await inboundPayloadBelongsToSession(admin, entry({ event: "account.disconnected" }))).toBe(
      true,
    );

    expect(questions).toEqual([]);
  });

  it("message and model review WITHOUT account are declined — the provider always sends it to them", async () => {
    for (const event of ["message.received", "message.sent", "whatsapp.template.status_updated"]) {
      const { admin } = database(OF_SESSION);
      expect(await inboundPayloadBelongsToSession(admin, entry({ event })), event).toBe(false);
    }
  });

  it("number event WITHOUT count passes the guard — the number checks it, in `zernioInbound`", async () => {
    const { admin } = database(OF_SESSION);
    expect(
      await inboundPayloadBelongsToSession(admin, entry({ event: "whatsapp.number.suspended", number: {} })),
    ).toBe(true);
  });

  it("session without account REFUSE — failed closed (the bank constraint currently prevents this state)", async () => {
    const { admin } = database(null);
    expect(
      await inboundPayloadBelongsToSession(admin, entry({ account: { id: OTHER_DO_SPACE } })),
    ).toBe(false);
  });

  it("Reading the session THROWS — never becomes silently accepted", async () => {
    const { admin } = database(OF_SESSION, true);
    await expect(
      inboundPayloadBelongsToSession(admin, entry({ account: { id: OTHER_DO_SPACE } })),
    ).rejects.toThrow("zernio_session_lookup_failed");
  });

  it("body that is not JSON does not drop the guard", () => {
    expect(contaDoEventoZernio("isto não é json")).toBeNull();
  });
});
