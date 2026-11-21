import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { prefetch } = vi.hoisted(() => ({ prefetch: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ prefetch }) }));

import { usePrefetchPorIntencao } from "./prefetchPorIntencao";

beforeEach(() => {
  prefetch.mockClear();
});

describe("usePrefetchPorIntencao", () => {
  it("não pede nada ao montar — o menu não prefetcha sozinho", () => {
    renderHook(() => usePrefetchPorIntencao());
    expect(prefetch).not.toHaveBeenCalled();
  });

  it("desliga o prefetch automático do Link junto do resto", () => {
    const { result } = renderHook(() => usePrefetchPorIntencao());
    // A chave viaja no mesmo objeto do handler: espalhar as duas metades num
    // `<Link>` é o que impede o estado "lembrei do handler, esqueci do false".
    expect(result.current("/app/inbox").prefetch).toBe(false);
  });

  it("pede no ponteiro e no foco — os dois sinais que antecedem o clique", () => {
    const { result } = renderHook(() => usePrefetchPorIntencao());
    const inbox = result.current("/app/inbox");
    inbox.onPointerEnter();
    expect(prefetch).toHaveBeenCalledWith("/app/inbox");

    const agenda = result.current("/app/agenda");
    agenda.onFocus();
    expect(prefetch).toHaveBeenCalledWith("/app/agenda");
  });

  it("não repete o pedido do mesmo destino: ponteiro que entra e sai não vira rajada", () => {
    const { result } = renderHook(() => usePrefetchPorIntencao());
    const inbox = result.current("/app/inbox");
    inbox.onPointerEnter();
    inbox.onPointerEnter();
    inbox.onFocus();
    expect(prefetch).toHaveBeenCalledTimes(1);
  });
});
