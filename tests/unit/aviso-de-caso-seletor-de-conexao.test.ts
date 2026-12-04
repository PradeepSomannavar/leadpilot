import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

import type { DbErrorLike } from "@/lib/channels/archived";
import { PROVIDERS_DE_MENSAGEM, capabilitiesOf } from "@/lib/channels/capabilities";
import { listSelectableChannels } from "@/lib/channels/selectable";

type Answer = { data: Record<string, unknown>[] | null; error: DbErrorLike | null };

interface Builder {
  select(columns: string): Builder;
  eq(column: string, value: string): Builder;
  is(column: string, value: null): Builder;
  in(column: string, values: readonly string[]): Builder;
  order(column: string, opts: { ascending: boolean }): Builder;
  then(resolves: (v: Answer) => unknown): Promise<unknown>;
}

function fakeDb(answer: Answer) {
  const columnsRequests: string[] = [];
  const build = (): Builder => {
    const b: Builder = {
      select(columns) {
        columnsRequests.push(columns);
        return b;
      },
      eq: () => b,
      is: () => b,
      in: () => b,
      order: () => b,
      then(resolves) {
        return Promise.resolve(answer).then(resolves);
      },
    };
    return b;
  };
  return {
    db: { from: () => build() } as unknown as SupabaseClient,
    colunasPedidas: columnsRequests,
  };
}


const ROWS = PROVIDERS_DE_MENSAGEM.map((provider, i) => ({
  id: `00000000-0000-4000-8000-00000000000${i}`,
  display_name: `Canal ${i}`,
  status: "WORKING",
  phone_number: `+55319999900${i}`,
  waha_session_name: `sessao_${i}`,
  provider,
}));

describe("listSelectableChannels — the ability to send free text", () => {
  it("responds by CAPACITY, for every message provider, without exception handwritten", async () => {
    const { db } = fakeDb({ data: ROWS, error: null });
    const channels = await listSelectableChannels(db, "org-1");

    expect(channels).toHaveLength(ROWS.length);
    for (const [i, provider] of PROVIDERS_DE_MENSAGEM.entries()) {
      expect(channels[i]?.aceitaMensagemLivre).toBe(capabilitiesOf(provider).freeformOutsideWindow);
    }


    const responses = new Set(channels.map((c) => c.aceitaMensagemLivre));
    expect(responses.size).toBe(2);
  });

  it("the query asks for the provider's column — without it the projection would be a guess", async () => {
    const { db, colunasPedidas: columnsRequests } = fakeDb({ data: ROWS, error: null });
    await listSelectableChannels(db, "org-1");
    expect(columnsRequests[0]).toContain("provider");
  });

  it("DTO does NOT expose the provider — the screen receives the capability, never the name", async () => {
    const { db } = fakeDb({ data: ROWS, error: null });
    const channels = await listSelectableChannels(db, "org-1");
    for (const channel of channels) {
      expect(Object.hasOwn(channel, "provider")).toBe(false);
    }
  });

  it("provider this image doesn't know responds `false` instead of dropping the selector", async () => {
    const { db } = fakeDb({
      data: [{ ...ROWS[0], provider: "provedor_do_futuro" }],
      error: null,
    });
    const channels = await listSelectableChannels(db, "org-1");
    expect(channels).toHaveLength(1);
    expect(channels[0]?.aceitaMensagemLivre).toBe(false);
  });
});
