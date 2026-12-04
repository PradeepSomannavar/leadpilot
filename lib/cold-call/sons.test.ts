import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const oscillators: { frequency: number[] }[] = [];
const disconnected = vi.fn();

class AudioContextOfTest {
  currentTime = 0;
  destination = {};
  resume = async () => {};
  createOscillator() {
    const o = { frequency: [] as number[] };
    oscillators.push(o);
    return {
      frequency: { setValueAtTime: (hz: number) => o.frequency.push(hz) },
      connect: () => {},
      start: () => {},
      stop: () => {},
    };
  }
  createGain() {
    return {
      gain: { setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} },
      connect: () => {},
      disconnect: disconnected,
    };
  }
}

describe("Call sounds", () => {
  beforeEach(() => {
    oscillators.length = 0;
    disconnected.mockClear();
    vi.useFakeTimers();
    vi.stubGlobal("window", globalThis);
    vi.stubGlobal("AudioContext", AudioContextOfTest);
    vi.resetModules();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("Dialing loops the Brazilian ringtone and stops on request", async () => {
    const { tocarDiscando: playDialing } = await import("./sons");
    const stopLocal = playDialing();
    const rings = () => oscillators.filter((o) => o.frequency[0] === 425).length;
    expect(rings()).toBe(1);
    vi.advanceTimersByTime(5000);
    expect(rings()).toBe(2);
    stopLocal();
    expect(disconnected).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(20000);
    expect(rings()).toBe(2);
  });

  it("Rejection plays the busy signal", async () => {
    const { tocarRecusada: playRejected } = await import("./sons");
    playRejected();
    expect(oscillators.map((o) => o.frequency[0])).toEqual([425, 425, 425, 425, 425]);
  });

  it("Answering raises the tone; ending lowers it", async () => {
    const { tocarAtendeu: playAnswered, tocarEncerrou: playClosed } = await import("./sons");
    playAnswered();
    expect(oscillators.map((o) => o.frequency[0])).toEqual([659, 880, 1175]);
    oscillators.length = 0;
    playClosed();
    expect(oscillators.map((o) => o.frequency[0])).toEqual([494, 330]);
  });
});
