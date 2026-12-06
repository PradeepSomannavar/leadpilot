import fs from "node:fs";
import path from "node:path";

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { FormularioDeConversoesGoogle } from "@/app/app/settings/conversoes/_formGoogle";
import type { GoogleConnectionState } from "@/lib/plataformas-de-anuncio/google/estado-da-conexao";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/app/actions/settings/updateGoogleAdsConnection", () => ({
  updateGoogleAdsConnection: vi.fn(),
}));

afterEach(cleanup);

const WITHOUT_CONNECTION: GoogleConnectionState = {
  temRefreshToken: false,
  habilitada: false,
  customerId: null,
  loginCustomerId: null,
  conversionActionId: null,
};

const LINK_OF_CONNECT = /\/api\/v1\/plataformas-de-anuncio\/google\/connect/;

function linksOfConnect(container: HTMLElement): Element[] {
  return Array.from(container.querySelectorAll("a")).filter((a) =>
    LINK_OF_CONNECT.test(a.getAttribute("href") ?? ""),
  );
}

describe("Google Ads card", () => {
  it("without credentials: no link to connect, and says what is missing by name", () => {
    const { container } = render(
      <FormularioDeConversoesGoogle
        estado={WITHOUT_CONNECTION}
        idioma="en"
        configurado={false}
        falta={["GOOGLE_ADS_DEVELOPER_TOKEN", "GOOGLE_ADS_OAUTH_CLIENT_SECRET"]}
      />,
    );
    expect(linksOfConnect(container)).toHaveLength(0);
    expect(screen.getByTestId("google-ads-nao-configurado")).toBeTruthy();
    const missing = screen.getByTestId("google-ads-o-que-falta").textContent ?? "";
    expect(missing).toContain("GOOGLE_ADS_DEVELOPER_TOKEN");
    expect(missing).toContain("GOOGLE_ADS_OAUTH_CLIENT_SECRET");
  });

  it("without credentials and ALREADY connected before: neither the form nor the reconnect appear", () => {
    const { container } = render(
      <FormularioDeConversoesGoogle
        estado={{ ...WITHOUT_CONNECTION, temRefreshToken: true, customerId: "1234567890" }}
        idioma="en"
        configurado={false}
        falta={["GOOGLE_ADS_DEVELOPER_TOKEN"]}
      />,
    );
    expect(linksOfConnect(container)).toHaveLength(0);
    expect(container.querySelector("form")).toBeNull();
  });

  it("with the credentials: the connect button appears", () => {
    const { container } = render(
      <FormularioDeConversoesGoogle estado={WITHOUT_CONNECTION} idioma="en" configurado falta={[]} />,
    );
    expect(linksOfConnect(container)).toHaveLength(1);
    expect(screen.queryByTestId("google-ads-nao-configurado")).toBeNull();
  });

  it("the page passes the two config functions — not a hard-coded value", () => {
    const source = fs.readFileSync(
      path.join(__dirname, "..", "..", "app", "app", "settings", "conversoes", "page.tsx"),
      "utf8",
    );
    expect(source).toMatch(/configurado=\{isGoogleAdsConfigured\(estadoGoogle.api\)\}/);
    expect(source).toMatch(/falta=\{missingGoogleAdsConnectionRequirements\(estadoGoogle.api\)\}/);
  });
});
