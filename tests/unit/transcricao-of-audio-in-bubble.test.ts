import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";



const handler = fs.readFileSync(
  path.resolve(__dirname, "../../app/api/v1/messages/_handler.ts"),
  "utf8",
);

describe("audio transcription in inbox bubble (#2057)", () => {
  it("the SELECT of inbox messages (MSG_COLS) brings up the transcription columns", () => {
    const cols = /const MSG_COLS\s*=\s*"([^"]+)"/.exec(handler)?.[1];
    expect(cols).toBeDefined();
    expect(cols).toContain("media_derived_text");
    expect(cols).toContain("media_derived_status");
  });
});
