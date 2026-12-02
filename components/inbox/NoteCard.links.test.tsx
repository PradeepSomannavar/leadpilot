import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";

import { NoteCard } from "./NoteCard";
import type { Note } from "@/lib/types/messaging";

function noteLocal(over: Partial<Note> = {}): Note {
  return {
    id: "n1",
    conversation_id: "c1",
    body: "corpo da nota",
    created_by_user_id: "u1",
    created_by_name: "Ana Lima",
    created_at: "2026-11-10T12:00:00.000Z",
    media_storage_path: null,
    media_mime: null,
    media_size_bytes: null,
    media_expired_at: null,
    media_retention_days: null,
    ...over,
  } as Note;
}

describe("NoteCard — links in the body (#4576)", () => {
  it("An address in a note becomes an anchor with a new tab and safe rel alongside highlighted mentions", () => {
    render(
      <NoteCard
        note={noteLocal({
          body: "@[Ana Lima](mencao:2f9c1d80-0000-0000-0000-000000000000) o boleto está em www.banco.exemplo.com.br/b/9 e vence hoje",
        })}
      />,
    );

    const link = screen.getByRole("link", { name: "www.banco.exemplo.com.br/b/9" });
    expect(link).toHaveAttribute("href", "https://www.banco.exemplo.com.br/b/9");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link.getAttribute("rel")).toContain("noopener");
    expect(link.getAttribute("rel")).toContain("noreferrer");
    expect(screen.getByText("@Ana Lima")).toBeInTheDocument();
  });

  it("A note without an address remains plain text", () => {
    const { container } = render(<NoteCard note={noteLocal({ body: "Ligar amanhã\nàs 9h." })} />);

    expect(screen.queryAllByRole("link")).toHaveLength(0);
    expect(container.querySelector("p.whitespace-pre-wrap")?.textContent).toBe(
      "Ligar amanhã\nàs 9h.",
    );
  });
});
