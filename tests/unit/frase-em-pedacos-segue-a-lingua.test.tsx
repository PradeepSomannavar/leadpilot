import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/followup/useModelosAprovadosDoFluxo", () => ({
  useModelosAprovadosDoFluxo: () => ({ isLoading: false, isError: false, data: [] }),
}));

import { ActionForm } from "@/app/app/ai/followups/[id]/_components/forms/ActionForm";
import { SuspendedBanner } from "@/components/admin/tenants/SuspendedBanner";
import { IdiomaProvider } from "@/lib/i18n/IdiomaProvider";
import type { Idioma } from "@/lib/i18n/idiomas";

afterEach(cleanup);

function hintOfActionOfText(idioma: Idioma): string {
  const { container } = render(
    <IdiomaProvider locale={idioma}>
      <ActionForm config={{ mode: "text", body: "Oi" }} onChange={() => {}} />
    </IdiomaProvider>,
  );
  const hint = [...container.querySelectorAll("p")].find((p) => p.textContent?.includes("{{voltas}}"));
  expect(hint, "a dica do laço não foi achada no modo texto").toBeTruthy();
  return hint?.textContent ?? "";
}

function rangeOfSuspension(idioma: Idioma, daysBehind: number): string {

  const inValue = new Date(Date.now() - (daysBehind + 0.5) * 24 * 60 * 60 * 1000).toISOString();
  const { container } = render(
    <IdiomaProvider locale={idioma}>
      <SuspendedBanner suspendedAt={inValue} reason="motivo" />
    </IdiomaProvider>,
  );
  return container.textContent ?? "";
}

describe("the conjunction between the two loop variables passes through t()", () => {

  it("in Portuguese, the tip remains the same", () => {
    expect(hintOfActionOfText("en")).toContain(
      "Goes out exactly like this, without AI. In the loop, {{volta}} and {{voltas}} turn into the round number.",
    );
  });
});

describe("'there is' + duration is a gapped key", () => {

  it("in Portuguese, the suspension strip comes out as before", () => {
    expect(rangeOfSuspension("en", 3)).toContain("3 days ago");
    expect(rangeOfSuspension("en", 14)).toContain("2 weeks ago");
  });

});
