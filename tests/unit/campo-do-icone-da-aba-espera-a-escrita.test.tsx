import { fireEvent, render, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

import { CampoDoIconeDaAba } from "@/components/branding/CampoDoIconeDaAba";


const URL_RECORDED =
  "https://projeto.supabase.co/storage/v1/object/public/brand-logos/platform/11111111-1111-4111-8111-111111111111.png";


function postponed<T>() {
  let resolvesLocal!: (value: T) => void;
  const promise = new Promise<T>((resolves) => {
    resolvesLocal = resolves;
  });
  return { promessa: promise, resolver: resolvesLocal };
}

function uploadByScreen() {
  const { container } = render(<CampoDoIconeDaAba iconeDaCamada={{ url: null }} />);
  const field = container.querySelector("#icone-da-aba") as HTMLInputElement;
  const preview = container.querySelector("[data-previa-do-icone]") as HTMLElement;
  fireEvent.change(field, {
    target: { files: [new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "icone.png", { type: "image/png" })] },
  });
  return { container, previa: preview };
}

describe("tab icon field expects WRITING, not clock", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("only changes the preview when the response body arrives", async () => {
    const write = postponed<{ ok: boolean; json: () => Promise<unknown> }>();
    const body = postponed<unknown>();
    vi.stubGlobal(
      "fetch",
      vi.fn(() => write.promessa),
    );

    const { container, previa: preview } = uploadByScreen();


    expect(preview).toHaveAttribute("data-previa-do-icone", "desenhado");
    expect(toast.success).not.toHaveBeenCalled();


    write.resolver({ ok: true, json: () => body.promessa as Promise<never> });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Tab icon updated."));
    expect(preview).toHaveAttribute("data-previa-do-icone", "desenhado");


    body.resolver({ data: { logo_url: URL_RECORDED } });
    await waitFor(() =>
      expect(container.querySelector("[data-previa-do-icone]")).toHaveAttribute(
        "data-previa-do-icone",
        "arquivo",
      ),
    );
    expect(container.querySelector('[data-previa-do-icone="arquivo"] img')).toHaveAttribute(
      "src",
      URL_RECORDED,
    );
    expect(router.refresh).toHaveBeenCalled();
  });

  it("keeps the drawing when the route refuses to climb", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: false,
        json: async () => ({ error: { code: "rate_limited" } }),
      })),
    );

    const { previa: preview } = uploadByScreen();

    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(preview).toHaveAttribute("data-previa-do-icone", "desenhado");
    expect(toast.success).not.toHaveBeenCalled();
    expect(router.refresh).not.toHaveBeenCalled();
  });
});
