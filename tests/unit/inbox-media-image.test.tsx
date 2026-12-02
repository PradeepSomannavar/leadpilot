import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ImageMedia } from "@/components/inbox/media/ImageMedia";
import { StickerMedia } from "@/components/inbox/media/StickerMedia";

describe("ImageMedia", () => {
  it("render the image pointing to the media endpoint", () => {
    render(<ImageMedia messageId="m1" alt="Image received" />);
    const img = screen.getByAltText("Image received");
    expect(img).toHaveAttribute("src", "/api/v1/messages/m1/media");
  });

  it("disable the button until the image loads", () => {
    render(<ImageMedia messageId="m1" alt="Image received" />);
    const btn = screen.getByRole("button", { name: /Zoom image/i });
    expect(btn).toBeDisabled();
  });

  it("enable the button after the image loads", () => {
    render(<ImageMedia messageId="m1" alt="Image received" />);
    const btn = screen.getByRole("button", { name: /Zoom image/i });
    fireEvent.load(screen.getByAltText("Image received"));
    expect(btn).not.toBeDisabled();
  });

  it("opens the lightbox on click after it loads", () => {
    render(<ImageMedia messageId="m1" alt="Image received" />);
    fireEvent.load(screen.getByAltText("Image received"));
    fireEvent.click(screen.getByRole("button", { name: /Zoom image/i }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("shows fallback when image fails", () => {
    render(<ImageMedia messageId="m1" alt="Image received" />);
    fireEvent.error(screen.getByAltText("Image received"));
    expect(screen.getByText("Media unavailable")).toBeInTheDocument();
  });


  it("[DISCRIMINATE] the uploaded thumbnail has 'Download image' by ?download=1", () => {
    render(<ImageMedia messageId="m1" alt="Image received" />);
    fireEvent.load(screen.getByAltText("Image received"));
    const link = screen.getByRole("link", { name: /Download image/i });
    expect(link).toHaveAttribute("href", "/api/v1/messages/m1/media?baixar=1");
  });

  it("[DISCRIMINATE] the enlarged photo has the 'Download' button", () => {
    render(<ImageMedia messageId="m1" alt="Image received" />);
    fireEvent.load(screen.getByAltText("Image received"));
    fireEvent.click(screen.getByRole("button", { name: /Zoom image/i }));
    const dialogLocal = screen.getByRole("dialog");
    const link = Array.from(dialogLocal.querySelectorAll("a")).find((a) => a.textContent === "Download");
    expect(link).toHaveAttribute("href", "/api/v1/messages/m1/media?baixar=1");
  });

  it("While Loading doesn't offer to download, and Note Media (another route) never offers", () => {
    const { unmount } = render(<ImageMedia messageId="m1" alt="Image received" />);
    expect(screen.queryByRole("link", { name: /Download image/i })).toBeNull();
    unmount();
    render(<ImageMedia messageId="m1" alt="Imagem da nota" src="/api/v1/notas/n1/midia" />);
    fireEvent.load(screen.getByAltText("Imagem da nota"));
    expect(screen.queryByRole("link", { name: /Download image/i })).toBeNull();
  });
});

describe("StickerMedia", () => {
  it("render skeleton while loading", () => {
    render(<StickerMedia messageId="m2" />);
    const skeleton = document.querySelector("[data-esqueleto]");
    expect(skeleton).toBeInTheDocument();
  });

  it("render the sticker without bubble frame", () => {
    render(<StickerMedia messageId="m2" />);
    const img = screen.getByAltText("Sticker");
    expect(img).toHaveAttribute("src", "/api/v1/messages/m2/media");
  });

  it("remove skeleton after loading", () => {
    render(<StickerMedia messageId="m2" />);
    const img = screen.getByAltText("Sticker");
    fireEvent.load(img);
    const skeleton = document.querySelector("[data-esqueleto]");
    expect(skeleton).not.toBeInTheDocument();
  });

  it("shows stable box on error (h-40 w-40)", () => {
    render(<StickerMedia messageId="m2" />);
    const img = screen.getByAltText("Sticker");
    fireEvent.error(img);
    const stableBox = document.querySelector(".h-40.w-40");
    expect(stableBox).toBeInTheDocument();
    expect(screen.getByText("Media unavailable")).toBeInTheDocument();
  });
});

describe("ImageMedia — enlarged image zoom", () => {
  const ALT = "Image received";

  function openLightbox() {
    render(<ImageMedia messageId="m1" alt={ALT} />);
    fireEvent.load(screen.getByAltText(ALT));
    fireEvent.click(screen.getByRole("button", { name: /Zoom image/i }));
    return screen.getByRole("dialog");
  }


  function imageAmpliada(dialog: HTMLElement) {
    return within(dialog).getByAltText(ALT) as HTMLImageElement;
  }

  it("(a) thumbnail opens lightbox and preserves alt/DialogTitle", () => {
    const dialog = openLightbox();
    expect(dialog).toBeInTheDocument();
    expect(within(dialog).getByRole("heading", { name: ALT })).toBeInTheDocument();
    expect(imageAmpliada(dialog)).toHaveAttribute("alt", ALT);
  });

  it("(b) clicking on the enlarged image applies the 2× scale", () => {
    const dialog = openLightbox();
    fireEvent.click(imageAmpliada(dialog));
    expect(imageAmpliada(dialog).style.transform).toBe("scale(2)");
  });

  it("(c) the second click returns the image to its original size", () => {
    const dialog = openLightbox();
    fireEvent.click(imageAmpliada(dialog));


    expect(imageAmpliada(dialog).style.transform).toBe("scale(2)");
    fireEvent.click(imageAmpliada(dialog));
    expect(imageAmpliada(dialog).style.transform).toBe("");
  });

  it("(d) the close button keeps closing the lightbox", () => {
    openLightbox();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("(e) clicking on the image does not close the dialog", () => {
    const dialog = openLightbox();
    fireEvent.click(imageAmpliada(dialog));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});
