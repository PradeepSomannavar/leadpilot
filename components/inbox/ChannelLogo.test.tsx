import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ChannelLogo } from "./ChannelLogo";

describe("ChannelLogo", () => {
  it("canal desconhecido ainda desenha um ícone", () => {
    const html = renderToStaticMarkup(createElement(ChannelLogo, { channel: null }));
    expect(html).toContain("<svg");
    expect(html).toContain('aria-label="Channel"');
  });
});
