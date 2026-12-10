import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/env", () => ({ env: {} }));
vi.mock("@/lib/installation/config", () => ({ installationValue: async () => ({ valor: "" }) }));

import { sendEmail } from "@/lib/email/resend";

afterEach(() => vi.restoreAllMocks());

describe("shipping notice off", () => {
  it("explains missing setting without recipient, subject or body", async () => {
    const notice = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const result = await sendEmail({
      to: "titular-sintetico@example.test",
      subject: "Assunto privado sintético",
      html: "<p>Corpo privado sintético</p>",
      text: "Prévia privada sintética",
    });
    expect(result).toEqual({ ok: false, error: "not_configured" });
    expect(notice).toHaveBeenCalledOnce();
    const recorded = JSON.stringify(notice.mock.calls);
    expect(recorded).not.toMatch(/titular-sintetico|Assunto privado|Corpo privado|Prévia privada/);
    expect(recorded).toContain("RESEND_API_KEY");
  });
});
