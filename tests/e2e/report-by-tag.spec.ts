import { randomInt } from "node:crypto";

import { test, type Page } from "./helpers/test";

import { admin, capture, creds, expect, login, type Creds } from "./qa-l12-common";

const TAG = `rel-etq-${`${Date.now()}`.slice(-7)}`;

let c: Creds;
const conversations: string[] = [];
const contacts: string[] = [];

async function opensConversation(page: Page, name: string): Promise<string> {
  const r = await page.request.post("/api/v1/conversations/open-with-contact", {
    data: { phone_number: `+55119${randomInt(10_000_000, 100_000_000)}`, name: name },
  });
  expect(r.ok(), `open-with-contact (${name}): ${await r.text()}`).toBe(true);
  const { data: date } = (await r.json()) as { data: { conversation_id: string; contact_id: string } };
  conversations.push(date.conversation_id);
  contacts.push(date.contact_id);
  const free = await page.request.post(`/api/v1/conversations/${date.conversation_id}/release`, { data: {} });
  expect(free.ok(), `release da precondição livre: ${await free.text()}`).toBe(true);
  return date.conversation_id;
}

async function patch(page: Page, id: string, body: Record<string, unknown>): Promise<void> {
  const r = await page.request.patch(`/api/v1/conversations/${id}`, { data: body });
  expect(r.ok(), `PATCH ${id} ${JSON.stringify(body)}: ${await r.text()}`).toBe(true);
}

const itemOfList = (page: Page, id: string) =>
  page.locator(`button[data-conversation-id="${id}"]`);

test.describe("Reports › By Tag, By Screen (#1891)", () => {
  test.describe.configure({ timeout: 180_000 });

  test.beforeAll(() => {
    c = creds();
  });

  test.afterAll(async () => {
    if (conversations.length) {
      const { error: e1 } = await admin.from("conversations").delete().in("id", conversations);
      expect(e1).toBeNull();
    }
    if (contacts.length) {
      const { error: e2 } = await admin.from("contacts").delete().in("id", contacts);
      expect(e2).toBeNull();
    }
  });

  test("the line counts the three conversations and clicking takes you to all three in the All tab", async ({ page }) => {
    const manager = c.users.manager!;
    await login(page, manager.email, c.password);

    const open = await opensConversation(page, `Etiqueta ${TAG} aberta`);
    const withOwner = await opensConversation(page, `Etiqueta ${TAG} com dono`);
    const resolved = await opensConversation(page, `Etiqueta ${TAG} resolvida`);
    const control = await opensConversation(page, `Etiqueta ${TAG} controle`);

    const claim = await page.request.post(`/api/v1/conversations/${withOwner}/claim`, { data: {} });
    expect(claim.ok(), `claim: ${await claim.text()}`).toBe(true);
    await patch(page, open, { tags: [TAG] });
    await patch(page, withOwner, { tags: [TAG] });
    await patch(page, resolved, { status: "closed", tags: [TAG] });

    const { data: read, error } = await admin
      .from("conversations")
      .select("id, status, assigned_to_user_id, tags")
      .in("id", [open, withOwner, resolved]);
    expect(error).toBeNull();
    const byId = new Map((read ?? []).map((l) => [l.id as string, l]));
    expect(byId.get(resolved)?.status).toBe("closed");
    expect(byId.get(withOwner)?.assigned_to_user_id).toBe(manager.id);
    expect(byId.get(open)?.assigned_to_user_id).toBeNull();
    for (const l of byId.values()) expect(l.tags).toEqual([TAG]);

    await page.goto("/app/activities?aba=etiquetas");
    await expect(page.getByRole("tab", { name: "By tag" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(page.getByTestId("tabela-por-etiqueta")).toBeVisible({ timeout: 30_000 });

    const link = page.getByTestId("link-de-etiqueta").getByText(TAG, { exact: true });
    const row = page.getByTestId("linha-de-etiqueta").filter({ has: link });
    await expect(row).toHaveCount(1);
    await expect(row.locator("td")).toHaveText([TAG, "3", "2", "1", /\S/, /^\d{1,3}%$/]);
    expect(await link.getAttribute("href")).toBe(
      `/app/inbox?filter=all&tag=${encodeURIComponent(TAG)}`,
    );
    await capture(page, "relatorio-por-etiqueta-01-linha");

    await link.click();
    await page.waitForURL(new RegExp(`/app/inbox\\?filter=all&tag=${TAG}`), { timeout: 30_000 });
    await expect(page.getByRole("tab", { name: /Todas/i })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    for (const id of [open, withOwner, resolved]) {
      await expect(itemOfList(page, id)).toBeVisible({ timeout: 30_000 });
    }
    await expect(page.locator("button[data-conversation-id]")).toHaveCount(3);
    await expect(itemOfList(page, control), "a sem etiqueta fica fora").toHaveCount(0);
    await capture(page, "relatorio-por-etiqueta-02-inbox-todas");

    const listOfQueue = page.waitForResponse(
      (r) =>
        r.url().includes("/api/v1/conversations?") &&
        r.url().includes("comando=") &&
        r.url().includes(`tag=${TAG}`) &&
        r.status() === 200,
      { timeout: 30_000 },
    );
    await page.goto(`/app/inbox?tag=${encodeURIComponent(TAG)}`);
    const { data: ofQueue } = (await (await listOfQueue).json()) as { data: Array<{ id: string }> };
    const idsOfQueue = ofQueue.map((cv) => cv.id);
    expect(idsOfQueue).not.toContain(resolved);
    expect(idsOfQueue).not.toContain(withOwner);
    await expect(page.getByRole("tab", { name: /Fila/i }).first()).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(itemOfList(page, resolved), "a Fila esconde a resolvida").toHaveCount(0);
    await expect(itemOfList(page, withOwner), "a Fila esconde a que tem dono").toHaveCount(0);
  });
});
