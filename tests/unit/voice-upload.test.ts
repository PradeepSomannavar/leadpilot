import { describe, expect, it, vi } from "vitest";

const { createAdminClientMock, uploadMock } = vi.hoisted(() => ({
  createAdminClientMock: vi.fn(),
  uploadMock: vi.fn(),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: createAdminClientMock,
}));

import { voiceUpload } from "@/lib/agent-engine/agent/inbound-turn";

describe("voiceUpload", () => {
  it("go up to the whatsapp-media bucket with the path organizationId/conversationId/... — the prefix that isMediaPathOwnedBy requires", async () => {
    uploadMock.mockResolvedValue({ error: null });
    createAdminClientMock.mockReturnValue({ storage: { from: () => ({ upload: uploadMock }) } });

    const path = await voiceUpload({
      tenantId: "org1",
      conversationId: "conv1",
      jobId: "job1",
      seq: 2,
      audio: Buffer.from("fake-mp3"),
      mimeType: "audio/mpeg",
    });

    expect(path).toBe("org1/conv1/voz-agente-job1-2.mp3");
    expect(uploadMock).toHaveBeenCalledWith(
      "org1/conv1/voz-agente-job1-2.mp3",
      expect.any(Buffer),
      { contentType: "audio/mpeg", upsert: true },
    );
  });

  it("the official channel's opus voice note goes up as .ogg, with the tag audio/ogg;codecs=opus", async () => {
    uploadMock.mockResolvedValue({ error: null });
    createAdminClientMock.mockReturnValue({ storage: { from: () => ({ upload: uploadMock }) } });

    const path = await voiceUpload({
      tenantId: "org1",
      conversationId: "conv1",
      jobId: "job1",
      seq: 3,
      audio: Buffer.from("OggS"),
      mimeType: "audio/ogg;codecs=opus",
    });


    expect(path).toBe("org1/conv1/voz-agente-job1-3.ogg");
    expect(uploadMock).toHaveBeenCalledWith("org1/conv1/voz-agente-job1-3.ogg", expect.any(Buffer), {
      contentType: "audio/ogg;codecs=opus",
      upsert: true,
    });
  });

  it("uses upsert:true — a retry that synthesizes again cannot crash because the old path already exists", async () => {
    uploadMock.mockResolvedValue({ error: null });
    createAdminClientMock.mockReturnValue({ storage: { from: () => ({ upload: uploadMock }) } });

    await voiceUpload({
      tenantId: "org1",
      conversationId: "conv1",
      jobId: "job1",
      seq: 2,
      audio: Buffer.from("fake-mp3"),
      mimeType: "audio/mpeg",
    });

    const [, , options] = uploadMock.mock.calls[0]!;
    expect((options as { upsert: boolean }).upsert).toBe(true);
  });

  it("Storage error throws — never returns a path that doesn't exist", async () => {
    uploadMock.mockResolvedValue({ error: { message: "bucket indisponível" } });
    createAdminClientMock.mockReturnValue({ storage: { from: () => ({ upload: uploadMock }) } });

    await expect(
      voiceUpload({
        tenantId: "org1",
        conversationId: "conv1",
        jobId: "job1",
        seq: 1,
        audio: Buffer.from("x"),
        mimeType: "audio/mpeg",
      }),
    ).rejects.toThrow(/voz_upload_failed/);
  });
});
