import { describe, expect, it } from "vitest";

import { phoneToWhatsappId } from "@/lib/messaging/contact-card";
import { wahaContactPayload } from "@/lib/waha/contact-card";

describe("contact-card do transporte por QR", () => {
  it("wahaContactPayload inclui whatsappId só com dígitos", () => {
    const p = wahaContactPayload("Ana", "+55 11 99999-8888");
    expect(p.whatsappId).toBe(phoneToWhatsappId("+5511999998888"));
    expect(p.fullName).toBe("Ana");
  });
});
