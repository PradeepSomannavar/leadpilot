import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("@tanstack/react-query", () => ({
  useQuery: () => ({ data: { data: { templates: [] } }, isLoading: false }),
  useMutation: () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false }),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/api/client", () => ({
  apiClient: { get: vi.fn().mockResolvedValue({ data: { templates: [] } }), post: vi.fn() },
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({ useTagDeIdioma: () => "es-PY" }));
vi.mock("@/hooks/channels/useTemplates", () => ({
  useTemplates: () => ({
    isPending: false,
    data: { data: { waba: "1029384756", templates: [] } },
  }),
  useSyncTemplates: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useSaveTemplateValues: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

import { TemplatesClient } from "./TemplatesClient";
import { TemplatesParceiroClient } from "./TemplatesParceiroClient";

async function openForm(): Promise<HTMLElement> {
  const { container } = render(<TemplatesParceiroClient />);
  await userEvent.click(screen.getByRole("button", { name: "Create template" }));
  const form = container.querySelector<HTMLElement>("[data-formulario-do-modelo]");
  if (!form) throw new Error("o formulário de criar não abriu");
  return form;
}

function classes(el: Element | null): string[] {
  if (!el) throw new Error("elemento ausente — a estrutura do formulário mudou");
  return (el.getAttribute("class") ?? "").split(/\s+/).filter(Boolean);
}

describe("Template form — width fits 375px", () => {
  it("Below lg, the grid has ONE flexible-width column, not the implicit `auto` column", async () => {
    const form = await openForm();
    expect(classes(form)).toContain("grid-cols-1");
    expect(classes(form)).toContain("lg:grid-cols-[1fr_20rem]");
  });

  it("Both grid children have `min-w-0` — otherwise the item cannot shrink", async () => {
    const form = await openForm();
    const childrenLocal = Array.from(form.children);
    expect(childrenLocal.length, "o grid do formulário tem dois filhos (campos e prévia)").toBe(2);
    for (const child of childrenLocal) {
      expect(classes(child), `filho sem min-w-0: "${child.textContent?.slice(0, 30)}"`).toContain(
        "min-w-0",
      );
    }
  });

  it("No `flex-1` field has `min-width: auto`, the input default `size`", async () => {
    const form = await openForm();
    const flexible = Array.from(form.querySelectorAll<HTMLElement>(".flex-1"));
    expect(flexible.length, "o formulário tem campos flexíveis").toBeGreaterThan(0);
    for (const field of flexible) {
      expect(
        classes(field),
        `campo flex-1 sem min-w-0: ${field.tagName.toLowerCase()} "${field.getAttribute("aria-label") ?? ""}"`,
      ).toContain("min-w-0");
    }
  });

  it("The language selector has no fixed width below `sm`", async () => {
    const form = await openForm();
    const language = form.querySelector<HTMLElement>('[aria-label="Language"]');
    const cls = classes(language);
    expect(cls, "`w-56` sem prefixo volta a fixar 224px no celular").not.toContain("w-56");
    expect(cls).toContain("w-full");
    expect(cls).toContain("sm:w-56");
  });

  it("The preview wraps long words instead of widening the bubble", async () => {
    const form = await openForm();
    await userEvent.type(form.querySelector<HTMLElement>('[aria-label="Content"]')!, "Hola {{1}}");
    const preview = form.querySelector<HTMLElement>("[data-previa-do-modelo]");
    expect(classes(preview)).toContain("max-w-full");
    expect(classes(form.querySelector("[data-previa-do-modelo] p.whitespace-pre-wrap"))).toContain(
      "break-words",
    );
  });
});

describe("Official channel tab — the same form with the same fix", () => {
  it("Mounts the shared form with classes that contain it within 375px", async () => {
    const { container } = render(<TemplatesClient />);
    await userEvent.click(screen.getByRole("button", { name: "Create template" }));

    const form = container.querySelector<HTMLElement>('[data-formulario-do-modelo="criar"]');
    if (!form) throw new Error("a aba do canal oficial não abriu o formulário de criar");
    expect(classes(form)).toContain("grid-cols-1");
    expect(classes(form)).toContain("lg:grid-cols-[1fr_20rem]");

    const childrenLocal2 = Array.from(form.children);
    expect(childrenLocal2.length, "o grid do formulário tem dois filhos (campos e prévia)").toBe(2);
    for (const childLocal of childrenLocal2) expect(classes(childLocal)).toContain("min-w-0");

    const languageLocal = classes(form.querySelector<HTMLElement>('[aria-label="Language"]'));
    expect(languageLocal).toContain("w-full");
    expect(languageLocal).toContain("sm:w-56");
  });
});
