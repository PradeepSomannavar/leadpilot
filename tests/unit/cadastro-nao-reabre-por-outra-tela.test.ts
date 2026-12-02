import { beforeEach, describe, expect, it, vi } from "vitest";

const { envMock, banco: database } = vi.hoisted(() => ({
  envMock: { SIGNUP_MODE: "so_convite" } as Record<string, string | undefined>,
  banco: { linha: null as Record<string, unknown> | null, falharSemente: false },
}));

vi.mock("@/lib/env", () => ({ env: envMock }));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => {
      const reading = {
        select: () => reading,
        eq: () => reading,
        abortSignal: () => reading,
        maybeSingle: async () => ({ data: database.linha, error: null }),
      };
      return {
        ...reading,
        upsert: async (values: Record<string, unknown>, options?: { ignoreDuplicates?: boolean }) => {
          if (options?.ignoreDuplicates && database.falharSemente) {
            return { error: { code: "XX000", message: "fora do ar" } };
          }
          if (database.linha === null) {

            database.linha = { signup_mode: "aberto", ...values };
          } else if (!options?.ignoreDuplicates) {
            database.linha = { ...database.linha, ...values };
          }
          return { error: null };
        },
      };
    },
  }),
}));

import { esquecerModoDeCadastro, modoDeCadastro } from "@/lib/auth/politica-de-cadastro";
import { gravarComportamentoDaInstalacao } from "@/lib/instalacao/comportamento-servidor";
import { gravarDestinosInternos } from "@/lib/automation/destinos-internos-autorizados";
import { gravarMoldeDeIa } from "@/lib/instalacao/molde-de-ia-servidor";
import { createAdminClient } from "@/lib/supabase/admin";

const BEHAVIOR = {
  orcamento_de_ia: "on",
  exigir_assinatura_no_webhook: false,
  divulgacao_de_pagamento: "inject",
  promessa_semantica: true,
} as const;

beforeEach(() => {
  database.linha = null;
  database.falharSemente = false;
  envMock.SIGNUP_MODE = "so_convite";
  esquecerModoDeCadastro();
});

describe("the installation line is born with the mode in effect", () => {
  it("saving behavior in a non-line installation maintains `so_convite`", async () => {
    expect(await gravarComportamentoDaInstalacao(BEHAVIOR, "u-1")).toBe(true);
    expect(database.linha?.signup_mode).toBe("so_convite");
    esquecerModoDeCadastro();
    expect(await modoDeCadastro()).toBe("so_convite");
  });

  it("saving internal destinations in a lineless installation maintains `so_convite`", async () => {
    expect(await gravarDestinosInternos(["10.0.0.5"], "u-1")).toBe(true);
    expect(database.linha?.signup_mode).toBe("so_convite");
  });

  it("saving the AI template in a non-line installation maintains `so_convite`", async () => {

    const db = createAdminClient() as unknown as Parameters<typeof gravarMoldeDeIa>[0];
    expect(await gravarMoldeDeIa(db, null, "u-1")).toBe(true);
    expect(database.linha?.signup_mode).toBe("so_convite");
  });

  it("line that already exists does not have the mode changed by the seed", async () => {
    database.linha = { signup_mode: "aberto" };
    expect(await gravarComportamentoDaInstalacao(BEHAVIOR, "u-1")).toBe(true);
    expect(database.linha?.signup_mode).toBe("aberto");
  });

  it("without `SIGNUP_MODE`, installation continues `aberto` as before", async () => {
    envMock.SIGNUP_MODE = undefined;
    expect(await gravarComportamentoDaInstalacao(BEHAVIOR, "u-1")).toBe(true);
    expect(database.linha?.signup_mode).toBe("aberto");
  });

  it("seed refused by bank: does not record, instead creating the open line", async () => {
    database.falharSemente = true;
    expect(await gravarComportamentoDaInstalacao(BEHAVIOR, "u-1")).toBe(false);
    expect(database.linha).toBeNull();
  });
});
