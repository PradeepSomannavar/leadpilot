import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

describe("contador em memória", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-10T12:00:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("não acumula uma chave por janela vencida", async () => {
    const { checkRateLimit, __chavesEmMemoriaParaTeste } = await import("./rate-limit");
    const JANELA = 60;

    // 400 janelas consecutivas, uma chamada em cada. Antes do conserto isto deixava
    // 400 entradas no mapa; nenhuma delas volta a ser consultada.
    for (let i = 0; i < 400; i++) {
      await checkRateLimit("bucket:sonda", 10, JANELA);
      vi.advanceTimersByTime(JANELA * 1000);
    }

    expect(__chavesEmMemoriaParaTeste()).toBeLessThan(60);
  });

  it("mas NÃO apaga a janela viva — senão o teto deixa de barrar", async () => {
    // Guarda de vacuidade: um `_memBuckets.clear()` a cada chamada passaria no caso
    // de cima e desligaria o limitador inteiro, que é bem pior que o vazamento.
    const { checkRateLimit, __chavesEmMemoriaParaTeste } = await import("./rate-limit");

    const veredito: boolean[] = [];
    for (let i = 0; i < 4; i++) {
      veredito.push((await checkRateLimit("bucket:vivo", 3, 300)).allowed);
    }

    expect(veredito).toEqual([true, true, true, false]);
    expect(__chavesEmMemoriaParaTeste()).toBeGreaterThan(0);
  });

  it("a varredura não zera o balde VIVO sob rajada — e a rajada é quando ela dispara", async () => {
    const { checkRateLimit } = await import("./rate-limit");

    const barrados: boolean[] = [];
    for (let i = 0; i < 300; i++) {
      barrados.push(!(await checkRateLimit("bucket:rajada", 3, 300)).allowed);
    }

    expect(barrados.slice(0, 3)).toEqual([false, false, false]);
    expect(
      barrados.slice(3).every(Boolean),
      "alguma tentativa passou depois do teto: a varredura apagou o balde da janela viva",
    ).toBe(true);
  });

  it("chaves de buckets diferentes na MESMA janela convivem", async () => {
    const { checkRateLimit, __chavesEmMemoriaParaTeste } = await import("./rate-limit");

    await checkRateLimit("auth:login:ip:aaa", 5, 300);
    await checkRateLimit("auth:login:ip:bbb", 5, 300);
    await checkRateLimit("webhook_in:token", 5, 60);

    expect(__chavesEmMemoriaParaTeste()).toBe(3);
  });

  it("a janela virada zera a contagem — o contador é de janela FIXA", async () => {
    const { checkRateLimit } = await import("./rate-limit");

    expect((await checkRateLimit("bucket:vira", 1, 60)).count).toBe(1);
    expect((await checkRateLimit("bucket:vira", 1, 60)).allowed).toBe(false);

    vi.advanceTimersByTime(60_000);
    const depois = await checkRateLimit("bucket:vira", 1, 60);
    expect(depois.count).toBe(1);
    expect(depois.allowed).toBe(true);
  });
});
