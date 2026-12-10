import { beforeEach, describe, expect, it, vi } from "vitest";
import nodemailer from "nodemailer";

const mocks = vi.hoisted(() => ({ resendSend: vi.fn() }));
vi.mock("@/lib/env", () => ({ env: { NEXT_PUBLIC_APP_URL: "https://cadencias.test" } }));
vi.mock("@/lib/email/config", () => ({
  getSmtpConfig: async () => ({ host: "smtp.test", port: 587, security: "none", username: "", password: "", fromEmail: "a@cadencias.test", fromName: "A" }),
}));
vi.mock("@/lib/installation/config", () => ({ installationValue: async () => ({ valor: "sintetico@cadencias.test" }) }));
vi.mock("resend", () => ({ Resend: class { emails = { send: mocks.resendSend }; } }));

const URL_LONG = `https://cadencias.test/api/v1/webhooks/cadencia-descadastro/${"a".repeat(380)}.${"b".repeat(43)}`;
const headers = { "List-Unsubscribe": `<${URL_LONG}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" };
const sending = { to: "p@cadencias.test", subject: "s", html: "<p>x</p>", headers };

describe("Send headers reach both transports", () => {
  beforeEach(() => mocks.resendSend.mockReset().mockResolvedValue({ data: { id: "1" }, error: null }));
  it("SMTP raw message carries the full URL even when folded", async () => {
    const real = nodemailer.createTransport({ streamTransport: true, buffer: true });
    vi.spyOn(nodemailer, "createTransport").mockReturnValue(real);
    const { sendEmail } = await import("./smtp");
    const spy = vi.spyOn(real, "sendMail");
    expect((await sendEmail(sending)).ok).toBe(true);
    const raw = String((await spy.mock.results[0]!.value as { message: Buffer }).message);
    const expanded = raw.replace(/\r\n[ \t]+/g, " ");
    expect(expanded).toContain(`List-Unsubscribe: <${URL_LONG}>`);
    expect(expanded).toContain("List-Unsubscribe-Post: List-Unsubscribe=One-Click");
  });
  it("Resend receives headers in its call", async () => {
    const { sendEmail } = await import("./resend");
    expect((await sendEmail(sending)).ok).toBe(true);
    expect(mocks.resendSend.mock.calls[0]![0].headers).toEqual(headers);
  });
});
