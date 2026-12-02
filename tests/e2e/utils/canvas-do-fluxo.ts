import type { Page } from "@playwright/test";

export async function zoomAte(page: Page, target: number): Promise<void> {
  const scale = async (): Promise<number> =>
    page.locator(".react-flow__viewport").evaluate((el) => {
      const m = new DOMMatrixReadOnly(getComputedStyle(el).transform);
      return m.a || 1;
    });
  const zoomOut = page.locator(".react-flow__controls-zoomout");
  for (let i = 0; i < 10 && (await scale()) > target + 0.01; i++) {
    await zoomOut.click();
    await page.waitForTimeout(80);
  }
}
