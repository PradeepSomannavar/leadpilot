import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../..");
const FOLDERS = ["app", "lib", "components", "hooks", "workers"];

function files(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === "node_modules" ? [] : files(p);
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [p] : [];
  });
}

describe("embed between crm_leads and crm_stages names the FK", () => {
  it("no file embeds the other table without FK's tip", () => {
    const culpados: string[] = [];
    for (const f of FOLDERS.flatMap((d) => files(path.join(ROOT, d)))) {
      const src = fs.readFileSync(f, "utf8");
      const rel = path.relative(ROOT, f);
      if (/from\(\s*["']crm_leads["']\s*\)/.test(src) && /(?<!references )\bcrm_stages\s*\(/.test(src)) {
        culpados.push(`${rel}: crm_stages( sem !crm_leads_stage_id_fkey`);
      }
      if (/from\(\s*["']crm_stages["']\s*\)/.test(src) && /(?<!references )\bcrm_leads\s*\(/.test(src)) {
        culpados.push(`${rel}: crm_leads( sem !crm_leads_stage_id_fkey`);
      }
    }
    expect(culpados).toEqual([]);
  });
});
