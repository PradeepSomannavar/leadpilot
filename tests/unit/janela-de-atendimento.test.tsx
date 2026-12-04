import { readFileSync } from "node:fs";

import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { JanelaSelo } from "@/components/inbox/JanelaSelo";
import { estadoDaJanela, formatarDecorrido, formatarRestante } from "@/lib/channels/janela";

const NOW = new Date("2026-08-10T18:00:00Z");
const hLess = (h: number) => new Date(NOW.getTime() - h * 3_600_000).toISOString();

describe("the state of the window", () => {
  it("channel WITHOUT restriction has no clock — inventing it teaches you to ignore it", () => {

    expect(estadoDaJanela("waha", hLess(48), NOW)).toEqual({ tipo: "sem_restricao" });
  });

  it("restricted channel and recent client: open, with what remains", () => {
    const e = estadoDaJanela("zernio", hLess(1), NOW);
    expect(e.tipo).toBe("aberta");
    if (e.tipo === "aberta") expect(Math.round(e.restanteMs / 3_600_000)).toBe(23);
  });

  it("after 24 hours: closed, and it says HOW LONG has it been closed", () => {


    const e = estadoDaJanela("zernio", hLess(25), NOW);
    expect(e.tipo).toBe("fechada");
    if (e.tipo === "fechada") expect(Math.round((e.fechadaHaMs ?? 0) / 3_600_000)).toBe(1);
  });

  it("in EXACT 24 hours it has already closed — the edge is exclusive, like the platform", () => {
    const e = estadoDaJanela("zernio", hLess(24), NOW);
    expect(e.tipo).toBe("fechada");
    if (e.tipo === "fechada") expect(e.fechadaHaMs).toBe(0);
  });

  it("client who NEVER wrote: closed WITHOUT deadline — there was never closure", () => {


    expect(estadoDaJanela("zernio", null, NOW)).toEqual({ tipo: "fechada", fechadaHaMs: null });
  });

  it("Without a resolved channel, nothing crashes", () => {

    expect(estadoDaJanela(null, hLess(1), NOW)).toEqual({ tipo: "sem_restricao" });
  });
});

describe("how time is written", () => {
  it("hours and minutes when there is a lot left", () => {
    expect(formatarRestante(23 * 3_600_000 + 40 * 60_000)).toBe("23h 40m");
  });

  it("just minutes under an hour", () => {
    expect(formatarRestante(40 * 60_000)).toBe("40m");
  });

  it('below a minute does NOT become "0m" — which reads as closed', () => {
    expect(formatarRestante(30_000)).toBe("menos de 1m");
  });
});

describe("how long has it been", () => {
  it("just one unit — it’s already closed, and the minute doesn’t change the output", () => {
    expect(formatarDecorrido(3 * 86_400_000)).toBe("3d");
    expect(formatarDecorrido(5 * 3_600_000)).toBe("5h");
    expect(formatarDecorrido(20 * 60_000)).toBe("20m");
  });

  it("newly closed does not become \"0m\"", () => {
    expect(formatarDecorrido(30_000)).toBe("just now");
  });
});

describe("the seal on the screen", () => {
  it("does not render anything in unconstrained channel", () => {
    const { container } = render(<JanelaSelo provider="waha" lastInboundAt={hLess(1)} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("Shows remaining time when open", () => {
    render(<JanelaSelo provider="zernio" lastInboundAt={new Date(Date.now() - 3_600_000).toISOString()} />);
    expect(screen.getByText(/Window \d+h/)).toBeInTheDocument();
  });

  it("tells what to do when closed, not just that closed", () => {


    render(<JanelaSelo provider="zernio" lastInboundAt={new Date(Date.now() - 30 * 3_600_000).toISOString()} />);
    expect(screen.getByText(/template only/i)).toBeInTheDocument();
  });

  it("and says HOW LONG HAS it been closed — 20 minutes and a month call for different decisions", () => {
    render(<JanelaSelo provider="zernio" lastInboundAt={new Date(Date.now() - 30 * 3_600_000).toISOString()} />);
    expect(screen.getByText(/window closed 6h/i)).toBeInTheDocument();
  });

  it("client who has never written does not get an invented deadline", () => {
    render(<JanelaSelo provider="zernio" lastInboundAt={null} />);
    expect(screen.getByText(/The client never wrote/i)).toBeInTheDocument();
  });
});

describe("the links that disappear without noise", () => {
  it("the rule lives in SEAM, not on the screen", () => {


    const source = readFileSync("components/inbox/JanelaSelo.tsx", "utf8");
    expect(source).toMatch(/estadoDaJanela/);
    expect(source, "a tela está decidindo por provider").not.toMatch(/"zernio"|"meta_cloud"|"waha"/);
  });

  it("the header MOUNT the seal — the rule alone shows nothing", () => {
    const source = readFileSync("components/inbox/ConversationHeader.tsx", "utf8");
    expect(source, "o selo não é montado, só mencionado").toMatch(/\n\s*<JanelaSelo\b/);
    expect(source).toMatch(/lastInboundAt=\{conversation\.last_inbound_at\}/);
  });

  it("`provider` arrives during the consultation — without it the seal never appears", () => {


    const source = readFileSync("app/api/v1/conversations/_handler.ts", "utf8");
    expect(source).toMatch(/channel_sessions:channel_session_id \(phone_number, display_name, provider[,)]/);
  });

  it("composer is BLOCKED when the window closed", () => {
    const source = readFileSync("components/inbox/InboxLayout.tsx", "utf8");
    expect(source).toMatch(/motivoDaJanela/);


    expect(source, "o motivo da janela não chega ao composer").toMatch(
      /janelaFechada=\{motivoDaJanela\}/,
    );
  });

  it("and the lock WINS alone with the flap open", () => {


    const source = readFileSync("components/inbox/InboxLayout.tsx", "utf8");
    expect(source).toMatch(/setAgoraJanela/);
    expect(source).toMatch(/setInterval/);
  });

  it("the internal note is NOT blocked by the window", () => {
    const source = readFileSync("components/inbox/Composer.tsx", "utf8");
    expect(source).toMatch(/janelaFechada/);
    expect(source, "a janela está barrando a nota").toMatch(
      /mode === "reply" && !!janelaFechada/,
    );
  });

  it("slash OFFERS the output — the approved template selector", () => {


    const source = readFileSync("components/inbox/InboxLayout.tsx", "utf8");


    expect(source).toMatch(/\{motivoDaJanela && \(\s*\n\s*<JanelaFechadaAviso/);
    const notice = readFileSync("components/inbox/JanelaFechadaAviso.tsx", "utf8");
    expect(notice).toMatch(/type: "template"/);
    expect(notice).toMatch(/template_name/);
  });

  it("the model comes out through the conversation CHANNEL, not always through the Meta", () => {
    const source = readFileSync("app/api/v1/messages/_handler.ts", "utf8");
    expect(source).toMatch(/adapter\.sendTemplate/);
    expect(source.indexOf("adapter.sendTemplate")).toBeLessThan(
      source.indexOf("sendTemplateForSession(supabase"),
    );
  });

  it("the account is the SAME as the agent's guardrail", () => {


    const source = readFileSync("lib/channels/janela.ts", "utf8");
    expect(source).toMatch(/from "@\/lib\/agent-engine\/guardrails\/messaging-window"/);
    expect(source).toMatch(/windowRemainingMs\(/);
  });
});

it("social network with closed window advises waiting for the customer without offering a model", () => {
  render(<JanelaSelo provider="zernio_social" lastInboundAt={null} />);
  expect(screen.getByText(/waiting for the client/)).toBeInTheDocument();
  expect(screen.queryByText(/template only/)).not.toBeInTheDocument();
});
