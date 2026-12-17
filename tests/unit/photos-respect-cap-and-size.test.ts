import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";


const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("catalog photos", () => {
  it("send_message only sends photos that fit in the shift's message ceiling", () => {
    const shift = read("lib/agent-engine/agent/inbound-turn.ts");
    const call = shift.slice(0, shift.indexOf("return sendWithPhotos("));
    const crop = call.slice(call.lastIndexOf("send: (finalBody"));
    const send = shift.slice(shift.indexOf("return sendWithPhotos("));
    expect(send.slice(0, send.indexOf("});"))).toMatch(/restantes:\s*\(\)\s*=>\s*maxSendsPerTurn\s*-\s*seq/);
    expect(crop).not.toMatch(/fotosDoProduto\.slice\(0,/);
  });

  it("the upload route only reads the body through the ceiling (tests/unit/uploads-passam-pelo-teto)", () => {
    const route = read("app/api/v1/products/[id]/fotos/route.ts");
    const ceiling = route.indexOf("readSizeLimitedBody(req");
    const reading = route.indexOf(".formData()");
    expect(ceiling).toBeGreaterThan(-1);
    expect(ceiling).toBeLessThan(reading);
    expect(route).not.toContain("req.formData()");
  });
});
