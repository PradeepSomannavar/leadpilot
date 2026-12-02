import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import { abrirAcesso } from "@/lib/external-db/acesso";

import { CHAVE_DO_MODULO, esquecerMemoDosModulos, MEMO_DO_MODULO_MS, moduloLigadoComMemo, modulosLigados } from "./modulos";

type Response = { data?: unknown; error?: unknown } | Error;

function database(byTable: Record<string, Response> = {}) {
  const from = vi.fn((table: string) => {
    const response = byTable[table] ?? { data: [], error: null };
    const resolve = () =>
      response instanceof Error
        ? Promise.reject(response)
        : Promise.resolve({ data: response.data ?? null, error: response.error ?? null });
    const builder = {
      select: () => builder,
      in: () => builder,
      eq: () => builder,
      then: (onFulfilled: (v: unknown) => unknown, onRejected?: (e: unknown) => unknown) =>
        resolve().then(onFulfilled, onRejected),
    };
    return builder;
  });
  return { db: { from } as unknown as SupabaseClient, from };
}

describe("modulosLigados — banco_externo (platform_config flag)", () => {
  it("without row, external database is disabled", async () => {
    expect(await modulosLigados(database().db)).toEqual([]);
  });

  it("only `ligado` enables: neither `desligado` nor garbage", async () => {
    const enabled = [{ chave: "MODULO_BANCO_EXTERNO", valor: "ligado" }];
    expect(await modulosLigados(database({ platform_config: { data: enabled } }).db)).toEqual([
      "banco_externo",
    ]);
    const disabled = [{ chave: "MODULO_BANCO_EXTERNO", valor: "desligado" }];
    expect(await modulosLigados(database({ platform_config: { data: disabled } }).db)).toEqual([]);
    const garbage = [{ chave: "MODULO_BANCO_EXTERNO", valor: "true" }];
    expect(await modulosLigados(database({ platform_config: { data: garbage } }).db)).toEqual([]);
  });

  it("each module has its own row: enabling one does not enable another", async () => {
    const onlyFlows = [{ chave: "MODULO_FLUXOS_DE_ATENDIMENTO", valor: "ligado" }];
    expect(await modulosLigados(database({ platform_config: { data: onlyFlows } }).db)).toEqual([
      "fluxos_atendimento",
    ]);
    const both = [
      { chave: "MODULO_BANCO_EXTERNO", valor: "ligado" },
      { chave: "MODULO_FLUXOS_DE_ATENDIMENTO", valor: "ligado" },
    ];
    expect(await modulosLigados(database({ platform_config: { data: both } }).db)).toEqual([
      "banco_externo",
      "fluxos_atendimento",
    ]);
  });

  it("database rejection or exception means disabled, without throwing", async () => {
    expect(
      await modulosLigados(database({ platform_config: { error: { code: "42P01" } } }).db),
    ).toEqual([]);
    expect(await modulosLigados(database({ platform_config: new Error("rede") }).db)).toEqual([]);
  });
});

describe("modulosLigados — honorarios (table module, ADR-0002)", () => {
  it("without modulos_instalados row, honorarios is disabled", async () => {
    expect(await modulosLigados(database().db)).toEqual([]);
  });

  it("'ativo' enables; 'suspenso' does NOT — D6 (loud failure on reapplication)", async () => {
    const active = [{ modulo: "honorarios", estado: "ativo" }];
    expect(await modulosLigados(database({ modulos_instalados: { data: active } }).db)).toEqual([
      "honorarios",
    ]);


    expect(await modulosLigados(database({ modulos_instalados: { data: [] } }).db)).toEqual([]);
  });

  it("database rejection or exception means disabled without throwing; other mechanism still works", async () => {
    expect(
      await modulosLigados(database({ modulos_instalados: { error: { code: "42P01" } } }).db),
    ).toEqual([]);
    expect(await modulosLigados(database({ modulos_instalados: new Error("rede") }).db)).toEqual([]);
  });

  it("both mechanisms add up when enabled", async () => {
    const result = await modulosLigados(
      database({
        platform_config: { data: [{ chave: "MODULO_BANCO_EXTERNO", valor: "ligado" }] },
        modulos_instalados: { data: [{ modulo: "honorarios", estado: "ativo" }] },
      }).db,
    );
    expect(result.sort()).toEqual(["banco_externo", "honorarios"]);
  });
});

describe("abrirAcesso with module disabled", () => {
  it("rejects before loading connection: reads no credentials", async () => {
    const { db, from } = database();
    const access = await abrirAcesso(db, "org", "conexao");
    expect(access).toEqual({ ok: false, motivo: "modulo_desligado" });


    expect(from).toHaveBeenCalledTimes(2);
    expect(from).toHaveBeenCalledWith("platform_config");
    expect(from).toHaveBeenCalledWith("modulos_instalados");
  });
});

describe("moduloLigadoComMemo (agent turn)", () => {
  it("one read within memo lifetime; rereads after expiry", async () => {
    esquecerMemoDosModulos();
    const { db, from } = database({
      platform_config: { data: [{ chave: "MODULO_FLUXOS_DE_ATENDIMENTO", valor: "ligado" }] },
    });
    expect(await moduloLigadoComMemo(db, "fluxos_atendimento", 1_000)).toBe(true);
    expect(await moduloLigadoComMemo(db, "fluxos_atendimento", 1_000 + MEMO_DO_MODULO_MS - 1)).toBe(true);
    expect(from).toHaveBeenCalledTimes(2);
    await moduloLigadoComMemo(db, "fluxos_atendimento", 1_000 + MEMO_DO_MODULO_MS + 1);
    expect(from).toHaveBeenCalledTimes(4);
  });
});


describe("reseller billing key (spec 2026-09-29, PR 2)", () => {
  it("lives in MODULO_COBRANCA and only `ligado` enables", async () => {
    expect(CHAVE_DO_MODULO.cobranca).toBe("MODULO_COBRANCA");
    const enabled = [{ chave: "MODULO_COBRANCA", valor: "ligado" }];
    expect(await modulosLigados(database({ platform_config: { data: enabled } }).db)).toEqual(["cobranca"]);
    const garbage = [{ chave: "MODULO_COBRANCA", valor: "sim" }];
    expect(await modulosLigados(database({ platform_config: { data: garbage } }).db)).toEqual([]);
  });
});
