import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { DocumentCard } from "@/components/inbox/media/DocumentCard";
import { VideoMedia } from "@/components/inbox/media/VideoMedia";

describe("VideoMedia", () => {
  it("renders <video> with controls pointing to the endpoint", () => {
    const { container } = render(<VideoMedia messageId="m4" />);
    const video = container.querySelector("video");
    expect(video).not.toBeNull();
    expect(video).toHaveAttribute("src", "/api/v1/messages/m4/media");
    expect(video).toHaveAttribute("controls");
  });

  it("stable aspect-video box maintains aspect ratio", () => {
    const { container } = render(<VideoMedia messageId="m4" />);
    const box = container.querySelector(".aspect-video");
    expect(box).not.toBeNull();
    expect(box).toHaveClass("relative", "w-full", "max-w-sm", "overflow-hidden", "rounded-lg");
  });

  it("shows skeleton while loading, disappears after loadedmetadata", () => {
    const { container } = render(<VideoMedia messageId="m4" />);
    const video = container.querySelector("video")!;
    const skeleton = container.querySelector(".absolute.inset-0");


    expect(skeleton).not.toBeNull();


    fireEvent(video, new Event("loadedmetadata"));


    expect(container.querySelector(".absolute.inset-0")).toBeNull();
  });

  it("shows fallback when video fails (inside container)", () => {
    const { container } = render(<VideoMedia messageId="m4" />);
    const video = container.querySelector("video")!;

    fireEvent.error(video);

    const aspectVideoBox = container.querySelector(".aspect-video");
    expect(aspectVideoBox).not.toBeNull();
    expect(screen.getByText("Media unavailable")).toBeInTheDocument();


    expect(aspectVideoBox?.contains(screen.getByText("Media unavailable"))).toBe(true);
  });
});

describe("DocumentCard", () => {
  it("shows label, size and download link", () => {
    render(
      <DocumentCard
        messageId="m5"
        mime="application/pdf"
        sizeBytes={3179614}
        storagePath="org/conv/m5.pdf"
        isOutbound={false}
      />,
    );

    expect(screen.getByText("Document PDF")).toBeInTheDocument();
    expect(screen.getByText(/3,0 MB/)).toBeInTheDocument();

    expect(screen.getByRole("link", { name: /^Document PDF \(3,0 MB\)$/ })).toHaveAttribute(
      "href",
      "/api/v1/messages/m5/media",
    );
    const link = screen.getByRole("link", { name: /Download Document PDF \(3,0 MB\)/i });
    expect(link).toHaveAttribute("href", "/api/v1/messages/m5/media?baixar=1");
    expect(link).toHaveAttribute("target", "_blank");
  });
});
