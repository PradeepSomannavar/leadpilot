import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { MessageBubble } from "@/components/inbox/MessageBubble";
import { NoteCard } from "@/components/inbox/NoteCard";
import { translate } from "@/lib/i18n/dicionario";
import type { Message, Note } from "@/lib/types/messaging";

const ROOT = join(process.cwd(), "supabase");
const WITH_DAYS = "Note attachment deleted by the retention policy ({n} days)";
const GENERIC = "Note attachment deleted by the retention policy.";

function note(over: Partial<Note> = {}): Note {
  return {
    id: "n1",
    conversation_id: "c1",
    body: "o cliente pediu o orçamento por telefone",
    created_by_user_id: "u1",
    created_by_name: "Ana",
    created_at: "2026-01-10T12:00:00.000Z",
    media_storage_path: null,
    media_mime: null,
    media_size_bytes: null,
    media_expired_at: null,
    media_retention_days: null,
    ...over,
  } as Note;
}


function message(over: Partial<Message> = {}): Message {
  return {
    id: "m1",
    organization_id: "o1",
    conversation_id: "c1",
    channel_session_id: "s1",
    contact_id: "ct1",
    external_id: null,
    type: "image",
    direction: "inbound",
    status: "delivered",
    ack: null,
    error_code: null,
    error_message: null,
    body: null,
    media_url: null,
    media_mime: "image/jpeg",
    media_size_bytes: 1024,
    media_storage_path: null,
    sent_via: null,
    sent_by_user_id: null,
    sent_at: "2026-01-10T12:00:00.000Z",
    delivered_at: null,
    read_at: null,
    metadata: null,
    edited_at: null,
    revoked_at: null,
    reply_to_message_id: null,
    created_at: "2026-01-10T12:00:00.000Z",
    ...over,
  } as Message;
}

function visible(text: string): HTMLElement {
  const inValue = screen.getByText(text);
  expect(inValue.closest(".sr-only"), `"${text}" só existe para leitor de tela`).toBeNull();
  return inValue;
}


function lastDefinition(sql: string): string | null {
  const brand = "create or replace function public.fn_enfileirar_midia_vencida";
  const post = sql.lastIndexOf(brand);
  return post === -1 ? null : sql.slice(post);
}

describe("internal note with attachment deleted by retention policy", () => {
  it("shows the notice in place of the attachment, with the policy days", () => {
    render(
      <NoteCard
        note={note({ media_expired_at: "2026-04-10T12:00:00.000Z", media_retention_days: 90 })}
      />,
    );
    visible("Note attachment deleted by the retention policy (90 days)");

    expect(screen.queryByText("Media unavailable")).toBeNull();
  });

  it("without recorded days, generic warning — never error text", () => {
    render(<NoteCard note={note({ media_expired_at: "2026-04-10T12:00:00.000Z" })} />);
    visible("Note attachment deleted by the retention policy.");
  });

  it("note that NEVER had an attachment does not receive any warning", () => {
    render(<NoteCard note={note()} />);
    expect(screen.queryByText(GENERIC)).toBeNull();
    expect(screen.queryByText(/política de retenção/)).toBeNull();

    expect(screen.queryByText("Media unavailable")).toBeNull();
  });

  it("the note prompt is the SAME card as the message — one pattern, two places", () => {
    render(
      <>
        <NoteCard
          note={note({ media_expired_at: "2026-04-10T12:00:00.000Z", media_retention_days: 90 })}
        />
        <MessageBubble
          message={message({ metadata: { media_status: "expired", media_retention_days: 365 } })}
        />
      </>,
    );


    const ofNote = visible("Note attachment deleted by the retention policy (90 days)");
    const ofMessage = visible("Media deleted by the retention policy (365 days)");


    expect(ofNote.parentElement?.className).toBe(ofMessage.parentElement?.className);
  });

  it("the message with deleted media shows the reason written, not just 'unavailable'", () => {
    render(
      <MessageBubble
        message={message({ metadata: { media_status: "expired", media_retention_days: 365 } })}
      />,
    );
    visible("Media deleted by the retention policy (365 days)");
    expect(screen.queryByText("Media unavailable")).toBeNull();

    expect(screen.queryByRole("img")).toBeNull();
  });


  it("step 2c of the chain records the mark that the screen reads and continues resetting the hands", () => {
    const files = readdirSync(join(ROOT, "migrations"))
      .filter((f) => f.endsWith(".sql"))
      .sort();
    const ofChain = [...files]
      .reverse()
      .map((f) => readFileSync(join(ROOT, "migrations", f), "utf8"))
      .find((sql) => sql.includes("create or replace function public.fn_enfileirar_midia_vencida"));
    const body = ofChain ? lastDefinition(ofChain) : null;
    expect(body, "nenhuma migration define fn_enfileirar_midia_vencida").not.toBeNull();

    const noteDeleted = /update public\.conversation_notes[\s\S]{0,600}?returning 1/;
    const excerpt = noteDeleted.exec(body!)?.[0] ?? "";
    expect(excerpt, "a cadeia não tem o UPDATE da nota do passo 2c").not.toBe("");
    expect(excerpt).toContain("media_storage_path = null");
    expect(excerpt).toContain("media_expired_at = now()");
    expect(excerpt).toContain("media_retention_days = v.retencao_dias");
  });

  it("the baseline appendix applies the column and the SAME string body", () => {
    const baseline = readFileSync(join(ROOT, "baseline.sql"), "utf8");
    expect(baseline).toContain("add column if not exists media_expired_at");
    expect(baseline).toContain("add column if not exists media_retention_days");

    const body = lastDefinition(baseline);
    expect(body, "o baseline não define fn_enfileirar_midia_vencida").not.toBeNull();
    const excerpt =
      /update public\.conversation_notes[\s\S]{0,600}?returning 1/.exec(body!)?.[0] ?? "";
    expect(excerpt).toContain("media_expired_at = now()");
    expect(excerpt).toContain("media_retention_days = v.retencao_dias");
  });
});

describe("Delete keyboard reachable note button (#4562)", () => {
  function buildWithDelete() {
    const onDelete = vi.fn();
    render(<NoteCard note={note()} onDelete={onDelete} />);
    return onDelete;
  }

  it("the Tab lands on the button, and it has an accessible name", async () => {
    const user = userEvent.setup();
    buildWithDelete();


    await user.tab();
    const button = screen.getByRole("button", { name: "Delete note" });
    expect(button).toHaveFocus();
    expect(button).not.toHaveAttribute("aria-hidden");
    expect(button).not.toHaveAttribute("tabindex", "-1");
  });

  it("with focus it becomes visible: the keyboard reveals what the hover revealed", async () => {
    const user = userEvent.setup();
    buildWithDelete();
    await user.tab();
    const button = screen.getByRole("button", { name: "Delete note" });

    const classes = button.className.split(/\s+/);


    expect(classes, "voltou a esconder o botão no toque").not.toContain("opacity-0");


    expect(classes).toContain("[@media(hover:hover)]:opacity-0");
    expect(classes).toContain("[@media(hover:hover)]:group-hover:opacity-100");

    expect(classes, "o foco do teclado não revela o botão").toContain("focus-visible:opacity-100");
  });

  it("from the keyboard the button also acts: Enter deletes the note", async () => {
    const user = userEvent.setup();
    const onDelete = buildWithDelete();
    await user.tab();
    await user.keyboard("{Enter}");
    expect(onDelete).toHaveBeenCalledTimes(1);
  });
});
