import { describe, expect, it, vi } from "vitest";

const PLACEHOLDER = "https://test-placeholder.invalid";
const oneTique = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("the Supabase placeholder in unit tests", () => {
  it("refuses without asking DNS: promise settles before next tick", async () => {
    let outcome: unknown = "ainda em voo — o fetch ao placeholder foi à rede";
    fetch(`${PLACEHOLDER}/rest/v1/api_audit_log`).then(
      () => (outcome = "respondeu"),
      (error: unknown) => (outcome = error),
    );
    await oneTique();

    expect(outcome).toBeInstanceOf(TypeError);
  });

  it("another host continues to fetch the environment — the refusal is only for the placeholder", async () => {

    const answer = await fetch("data:text/plain,ok");
    expect(await answer.text()).toBe("ok");
  });


  it.skipIf(process.env.NEXT_PUBLIC_SUPABASE_URL !== PLACEHOLDER)(
    "the loose audit of a handler reports the failure before the test is over",
    async () => {
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      const { audit } = await import("@/lib/audit");

      void audit({ action: "agenda.appointment_updated", organizationId: "aaaaaaaa-1111-4000-8000-00000000000a" });
      await oneTique();

      expect(error).toHaveBeenCalledWith(
        "[audit] insert error",
        expect.stringContaining("fetch failed"),
        { action: "agenda.appointment_updated" },
      );
      error.mockRestore();
    },
  );
});
