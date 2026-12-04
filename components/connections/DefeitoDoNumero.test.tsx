import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { CANNOT_RECEIVE_DETAIL, RESTRICTED_SEND_PREFIX } from "@/lib/channels/defeito-do-numero";
import { IdiomaProvider } from "@/lib/i18n/IdiomaProvider";

import { DefeitoDoNumero, numeroComDefeito } from "./DefeitoDoNumero";

function open(status: string, reason: string | null, locale = "pt-BR") {
  return render(
    <IdiomaProvider locale={locale}>
      <DefeitoDoNumero status={status} motivo={reason} />
    </IdiomaProvider>,
  );
}

describe("Number defect on the connections card", () => {
  it("⭐ Not receiving: the alert row explains the problem and next action", () => {
    open("WORKING", CANNOT_RECEIVE_DETAIL);
    const row = screen.getByTestId("defeito-do-numero");
    expect(row).toHaveAttribute("role", "alert");
    expect(row).toHaveTextContent("Meta reports that this number is not receiving messages. Reconnect the number.");
  });

  it("⭐ In Spanish", () => {
    open("WORKING", CANNOT_RECEIVE_DETAIL, "es");
    expect(screen.getByTestId("defeito-do-numero")).toHaveTextContent(
      "Meta reports that this number is not receiving messages. Reconnect the number.",
    );
  });

  it("Restricted sending: platform code appears in the text", () => {
    open("WORKING", `${RESTRICTED_SEND_PREFIX}131042`, "es");
    expect(screen.getByTestId("defeito-do-numero")).toHaveTextContent(
      "Meta restricted sending from this number (code 131042).",
    );
  });

  it("Control: a healthy number or another owner's reason renders nothing", () => {
    open("WORKING", null);
    expect(screen.queryByTestId("defeito-do-numero")).toBeNull();
    open("WORKING", "connection_repair_required");
    expect(screen.queryByTestId("defeito-do-numero")).toBeNull();
  });

  it("A disconnected number does not get the defect row — disconnection has its own badge and banner", () => {
    open("FAILED", CANNOT_RECEIVE_DETAIL);
    expect(screen.queryByTestId("defeito-do-numero")).toBeNull();
    expect(numeroComDefeito("FAILED", CANNOT_RECEIVE_DETAIL)).toBe(false);
  });

  it("The badge changes from connected to attention only for an online number with a defect", () => {
    expect(numeroComDefeito("WORKING", CANNOT_RECEIVE_DETAIL)).toBe(true);
    expect(numeroComDefeito("WORKING", `${RESTRICTED_SEND_PREFIX}368`)).toBe(true);
    expect(numeroComDefeito("WORKING", null)).toBe(false);
  });
});
