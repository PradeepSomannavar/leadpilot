import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { REPO_ROOT } from "./helpers/varrer-codigo";

const TARGET = "lib/channels/zernio/ingest.ts";

function withoutComments(ts: string): string {
  return ts.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, " ");
}

export function contactChains(ts: string): string[] {
  const limpo = withoutComments(ts);
  const cadeias: string[] = [];
  const opens = /\.from\(\s*["'`]contacts["'`]\s*\)/g;
  let m: RegExpExecArray | null;
  while ((m = opens.exec(limpo)) !== null) {
    const rest = limpo.slice(m.index);


    const end = rest.indexOf(";");
    cadeias.push(rest.slice(0, end === -1 ? rest.length : end));
  }
  return cadeias;
}


export function socialIdentityLookups(ts: string): string[] {
  return contactChains(ts).filter(
    (c) => /\.(eq|in)\(\s*["'`]social_identity["'`]/.test(c) && /\.select\(/.test(c),
  );
}

export function ignoresMergedRecord(chain: string): boolean {
  return /\.is\(\s*["'`]is_merged_into["'`]\s*,\s*null\s*\)/.test(chain);
}

const SOURCE = readFileSync(path.join(REPO_ROOT, TARGET), "utf8");
const SEARCHES = socialIdentityLookups(SOURCE);

describe("search for social_identity in public.contacts", () => {
  it("sees the corpus that exists — a scan that finds nothing is a scan that didn’t look", () => {
    expect(SEARCHES.length).toBeGreaterThanOrEqual(2);
  });

  it("ignores the merged record in EVERY search for social identity", () => {
    const withoutStores = SEARCHES.filter((c) => !ignoresMergedRecord(c)).map(
      (c) => `${TARGET} — busca por social_identity sem '.is("is_merged_into", null)': ${c.slice(0, 120).replace(/\s+/g, " ").trim()}`,
    );
    expect(withoutStores).toEqual([]);
  });

  it("accuses the defect and absolves the repair", () => {
    const defect = `const { data } = await admin.from("contacts").select("id").eq("organization_id", org).eq("social_identity", identity).maybeSingle();`;
    const repair = `const { data } = await admin.from("contacts").select("id").eq("organization_id", org).eq("social_identity", identity).is("is_merged_into", null).maybeSingle();`;

    expect(socialIdentityLookups(defect).map(ignoresMergedRecord)).toEqual([false]);
    expect(socialIdentityLookups(repair).map(ignoresMergedRecord)).toEqual([true]);


    expect(socialIdentityLookups(`// ${defect}`)).toEqual([]);

    const withProseInMedium = `await admin.from("contacts").select("id")\n  // por que a guarda existe\n  .eq("organization_id", org).eq("social_identity", identity).is("is_merged_into", null).maybeSingle();`;
    expect(socialIdentityLookups(withProseInMedium).map(ignoresMergedRecord)).toEqual([true]);


    expect(
      socialIdentityLookups(
        `await admin.from("contacts_arquivo").select("id").eq("social_identity", x);`,
      ),
    ).toEqual([]);


    expect(
      socialIdentityLookups(
        `await admin.from("contacts").insert({ social_identity: identity }).select("id").single();`,
      ),
    ).toEqual([]);
  });
});
