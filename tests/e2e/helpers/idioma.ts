import { expect, type Page } from "@playwright/test";

export async function trocarIdiomaPelaTela(page: Page, code: "pt-BR" | "es"): Promise<void> {
  const short = code === "es" ? "ES" : "PT";
  const button = page.getByTestId("seletor-de-idioma");
  if ((await button.innerText()).trim() === short) return;
  await page.evaluate(() => {
    (window as unknown as { __antesDaTroca?: boolean }).__antesDaTroca = true;
  });
  await button.click();
  await page.getByTestId(`idioma-${code}`).click();
  await page.waitForFunction(
    () => !(window as unknown as { __antesDaTroca?: boolean }).__antesDaTroca,
    undefined,
    { timeout: 60_000 },
  );
  await page.waitForLoadState("networkidle", { timeout: 60_000 });
  await expect(button).toHaveText(short);
}
