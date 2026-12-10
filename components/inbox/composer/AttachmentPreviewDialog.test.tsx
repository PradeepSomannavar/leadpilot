import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));

import { AttachmentPreviewDialog } from "./AttachmentPreviewDialog";
import { attachmentSupportsCaption, captionIndex } from "@/components/inbox/media/attachment-legenda";

const fileLocal = (nameLocal: string, typeLocal: string) =>
  new File([new Uint8Array([1, 2, 3])], nameLocal, { type: typeLocal });

const AUDIO = fileLocal("recado.ogg", "audio/ogg");
const IMAGE = fileLocal("tabela.jpg", "image/jpeg");
const VIDEO = fileLocal("tour.mp4", "video/mp4");
const DOCUMENT = fileLocal("contrato.pdf", "application/pdf");

const FIELDS_THAT_CARRY: [string, File][] = [
  ["imagem", IMAGE],
  ["vídeo", VIDEO],
  ["documento", DOCUMENT],
];

function mount(files: File[], captionInitial: string | null = null, noteInternal = false) {
  const onSend = vi.fn();
  render(
    <AttachmentPreviewDialog
      files={files}
      legendaInicial={captionInitial}
      notaInterna={noteInternal}
      sending={false}
      onCancel={vi.fn()}
      onSend={onSend}
    />,
  );
  return { onSend, enviar: () => fireEvent.click(screen.getByRole("button", { name: "Send" })) };
}

describe("The dialog requests a caption only where it is delivered (#3151)", () => {
  it("⭐ AUDIO attachment: the caption field is not rendered", () => {
    mount([AUDIO]);

    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.queryByLabelText("Caption")).toBeNull();
    expect(screen.queryByPlaceholderText("Caption (optional)")).toBeNull();
  });

  it("⭐ Audio with the feature's initial caption does NOT carry text when sent", () => {
    const { onSend, enviar: send } = mount([AUDIO], "Segue o áudio do preço");

    send();

    expect(onSend).toHaveBeenCalledWith("");
  });

  it.each(FIELDS_THAT_CARRY)(
    "CONTROL: %s keeps the field and the typed caption reaches onSend",
    (_type, file) => {
      const { onSend, enviar: sendLocal } = mount([file]);

      fireEvent.change(screen.getByLabelText("Caption"), { target: { value: "  Olha isso  " } });
      sendLocal();

      expect(onSend).toHaveBeenCalledWith("Olha isso");
    },
  );

  it("CONTROL: a MIXED queue of image + audio keeps the field and initial caption", () => {
    const { onSend, enviar: sendLocal2 } = mount([IMAGE, AUDIO], "Olha a tabela");

    expect(screen.getByLabelText("Caption")).toHaveValue("Olha a tabela");
    sendLocal2();

    expect(onSend).toHaveBeenCalledWith("Olha a tabela");
  });

  it("CONTROL: a MIXED queue starting with AUDIO also keeps the field", () => {
    const { onSend, enviar: sendLocal3 } = mount([AUDIO, IMAGE], "Olha a tabela");

    expect(screen.getByLabelText("Caption")).toHaveValue("Olha a tabela");
    sendLocal3();

    expect(onSend).toHaveBeenCalledWith("Olha a tabela");
  });

  it("CONTROL: an INTERNAL NOTE with audio keeps the field — text is the note body", () => {
    const { onSend, enviar: sendLocal4 } = mount([AUDIO], null, true);

    fireEvent.change(screen.getByLabelText("Caption"), { target: { value: " Ouvir antes de ligar " } });
    sendLocal4();

    expect(onSend).toHaveBeenCalledWith("Ouvir antes de ligar");
  });
});

describe("The pure sending rule (#3151)", () => {
  it("anexoLevaLegenda: audio has no caption; image, video and document do", () => {
    expect(attachmentSupportsCaption(AUDIO)).toBe(false);
    expect(attachmentSupportsCaption(IMAGE)).toBe(true);
    expect(attachmentSupportsCaption(VIDEO)).toBe(true);
    expect(attachmentSupportsCaption(DOCUMENT)).toBe(true);
  });

  it("indiceDaLegenda: the FIRST accepting item, or `-1` when none accepts", () => {
    expect(captionIndex([IMAGE, AUDIO])).toBe(0);
    expect(captionIndex([AUDIO, IMAGE])).toBe(1);
    expect(captionIndex([AUDIO, AUDIO])).toBe(-1);
    expect(captionIndex([])).toBe(-1);
  });
});
