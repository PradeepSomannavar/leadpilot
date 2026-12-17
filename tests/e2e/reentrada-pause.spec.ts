import { expect, test } from "./helpers/test";
import { admin, capture, creds, insertQaRecord, login, recordQaEvidence, type Creds } from "./qa-l12-common";

const SUFFIX = `${Date.now()}`.slice(-7);

let c: Creds;
let flowId = "";

async function triggerRecorded(): Promise<Record<string, unknown>> {
  const { data: date } = await admin.from("followup_flow_pointers").select("trigger_config").eq("id", flowId).single();
  return (date as { trigger_config: Record<string, unknown> }).trigger_config;
}

test.describe("Silence trigger re-entry pause", () => {
  test.describe.configure({ timeout: 300_000 });

  test.beforeAll(async () => {
    c = creds();
    flowId = await insertQaRecord("followup_flow_pointers", {
      organization_id: c.org_id,
      name: `Remarketing pausa ${SUFFIX}`,
      trigger_config: { kind: "silence", params: { threshold_minutes: 60 }, cancel_on_reply: true },
    });
  });

  test.afterAll(async () => {
    if (flowId) await admin.from("followup_flow_pointers").delete().eq("id", flowId);
  });

  test("pause for 48 hours, the pause survives another edition, and reset the strip", async ({ page }) => {
    await login(page, c.users.manager!.email, c.password);
    await page.goto(`/app/ai/followups/${flowId}`);

    const button = page.getByTestId("trigger-config-button");
    await expect(button).toBeVisible({ timeout: 60_000 });
    await expect(button).toHaveText(/Silêncio \(60 min\)/);

    await button.click();
    const panel = page.getByTestId("trigger-config-panel");
    const pause = panel.getByTestId("trigger-reentry-pause");
    await expect(pause).toHaveValue("0");
    await pause.fill("48");
    await capture(page, "pausa-01-campo-preenchido");
    await panel.getByTestId("trigger-config-save").click();

    await expect(button).toHaveText(/pausa de 48 h/, { timeout: 30_000 });
    await expect.poll(async () => (await triggerRecorded()).params).toMatchObject({ reentry_pause_minutes: 2880 });
    recordQaEvidence(`pausa · gravado = ${JSON.stringify(await triggerRecorded())}`);
    await capture(page, "pausa-02-rotulo-com-pausa");

    await button.click();
    await expect(pause).toHaveValue("48");
    await panel.locator("#trigger-threshold").fill("90");
    await panel.getByTestId("trigger-config-save").click();
    await expect(button).toHaveText(/90 min · pausa de 48 h/, { timeout: 30_000 });
    await expect
      .poll(async () => (await triggerRecorded()).params)
      .toMatchObject({ threshold_minutes: 90, reentry_pause_minutes: 2880 });

    await button.click();
    await pause.fill("0");
    await panel.getByTestId("trigger-config-save").click();
    await expect(button).not.toHaveText(/pausa/, { timeout: 30_000 });
    await expect
      .poll(async () => Object.keys((await triggerRecorded()).params as Record<string, unknown>))
      .not.toContain("reentry_pause_minutes");
    recordQaEvidence(`pausa · depois de zerar = ${JSON.stringify(await triggerRecorded())}`);
  });

  test("the ceiling of silence: refuses a ceiling lower than the minimum, and records and shows the track", async ({ page }) => {
    await login(page, c.users.manager!.email, c.password);
    await page.goto(`/app/ai/followups/${flowId}`);
    const button = page.getByTestId("trigger-config-button");
    await expect(button).toBeVisible({ timeout: 60_000 });

    await button.click();
    const panel = page.getByTestId("trigger-config-panel");
    await panel.locator("#trigger-threshold").fill("10");
    const ceiling = panel.getByTestId("trigger-max-silence");
    await ceiling.fill("5");
    await expect(panel.getByText("Must be greater than the minimum and at most 10080 (7 days).")).toBeVisible();
    await expect(panel.getByTestId("trigger-config-save")).toBeDisabled();

    await ceiling.fill("60");
    await expect(ceiling).toHaveAttribute("aria-invalid", "false");
    await expect(panel.locator("#trigger-threshold")).toHaveAttribute("aria-invalid", "false");
    await expect(panel.getByTestId("trigger-config-save")).toBeEnabled();
    await capture(page, "silencio-01-teto-de-60");
    await panel.getByTestId("trigger-config-save").click();
    await expect(button).toHaveText(/10–60 min/, { timeout: 30_000 });
    await expect
      .poll(async () => (await triggerRecorded()).params)
      .toMatchObject({ threshold_minutes: 10, max_silence_minutes: 60 });
    recordQaEvidence(`teto · gravado = ${JSON.stringify(await triggerRecorded())}`);
  });

  test("the pause counted from the last sending: turns on, records the base, and disconnects the strip", async ({ page }) => {
    await login(page, c.users.manager!.email, c.password);
    await page.goto(`/app/ai/followups/${flowId}`);
    const button = page.getByTestId("trigger-config-button");
    await expect(button).toBeVisible({ timeout: 60_000 });

    await button.click();
    const panel = page.getByTestId("trigger-config-panel");
    const pause = panel.getByTestId("trigger-reentry-pause");
    const base = panel.getByTestId("trigger-pause-basis");
    await pause.fill("0");
    await expect(base).toHaveCount(0);
    await pause.fill("24");
    await expect(base).toBeVisible();
    await expect(base).not.toBeChecked();
    await base.click();
    await expect(base).toBeChecked();
    await capture(page, "pausa-03-base-do-ultimo-envio");
    await panel.getByTestId("trigger-config-save").click();

    await expect(button).toHaveText(/no máximo 1× a cada 24 h/, { timeout: 30_000 });
    await expect
      .poll(async () => (await triggerRecorded()).params)
      .toMatchObject({ reentry_pause_minutes: 1440, reentry_pause_basis: "ultimo_envio" });
    recordQaEvidence(`base · gravado = ${JSON.stringify(await triggerRecorded())}`);

    await button.click();
    await expect(base).toBeChecked();
    await base.click();
    await panel.getByTestId("trigger-config-save").click();
    await expect(button).toHaveText(/pausa de 24 h/, { timeout: 30_000 });
    await expect
      .poll(async () => Object.keys((await triggerRecorded()).params as Record<string, unknown>))
      .not.toContain("reentry_pause_basis");
  });
});
