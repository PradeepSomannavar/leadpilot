// lib/grupos/sincronizar-filtro.test.ts — I1: a (re)conexão do número ressincroniza o filtro de grupos.
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import { sincronizarRecebimentoDeGrupos } from "./sincronizar-filtro";

const ORG = "11111111-1111-4111-8111-111111111111";
const SESS = "22222222-2222-4222-8222-222222222222";

function adminWithEnabled(enabled: number | Error) {
  const filters: Array<[string, unknown]> = [];
  const tables: string[] = [];
  const builder = {
    select: () => builder,
    eq(c: string, v: unknown) {
      filters.push([c, v]);
      return builder;
    },
    then(res: (v: unknown) => unknown, rej: (e: unknown) => unknown) {
      return enabled instanceof Error
        ? Promise.resolve({ count: null, error: enabled }).then(res, rej)
        : Promise.resolve({ count: enabled, error: null }).then(res, rej);
    },
  };
  const admin = {
    from: (t: string) => {
      tables.push(t);
      return builder;
    },
  } as unknown as SupabaseClient;
  return { admin, filtros: filters, tabelas: tables };
}

const e = { organizationId: ORG, channelSessionId: SESS, sessionRef: "sess_x" };

describe("sincronizarRecebimentoDeGrupos", () => {
  it("sessions with enabled database groups request organization-filtered WhatsApp intake", async () => {
    const { admin, filtros: filtersLocal, tabelas: tablesLocal } = adminWithEnabled(2);
    const set = vi.fn(async () => true);
    await expect(sincronizarRecebimentoDeGrupos(admin, set, e)).resolves.toBe(
      "sincronizado",
    );
    expect(set).toHaveBeenCalledWith("sess_x", true);
    expect(tablesLocal).toEqual(["channel_session_groups"]);
    expect(filtersLocal).toEqual(
      expect.arrayContaining([
        ["organization_id", ORG],
        ["channel_session_id", SESS],
        ["enabled", true],
      ]),
    );
  });

  it("sessions without enabled groups request IGNORE", async () => {
    const { admin } = adminWithEnabled(0);
    const setLocal = vi.fn(async () => true);
    await sincronizarRecebimentoDeGrupos(admin, setLocal, e);
    expect(setLocal).toHaveBeenCalledWith("sess_x", false);
  });

  it("unavailable database neither guesses nor touches WhatsApp", async () => {
    const { admin } = adminWithEnabled(new Error("fora do ar"));
    const setLocal2 = vi.fn(async () => true);
    await expect(sincronizarRecebimentoDeGrupos(admin, setLocal2, e)).resolves.toBe(
      "sem_leitura",
    );
    expect(setLocal2).not.toHaveBeenCalled();
  });

  it("never throws on WhatsApp failures; number connection outranks filter", async () => {
    const { admin } = adminWithEnabled(1);
    const setLocal3 = vi.fn(async () => {
      throw new Error("timeout");
    });
    await expect(sincronizarRecebimentoDeGrupos(admin, setLocal3, e)).resolves.toBe(
      "nao_confirmado",
    );
  });
});
