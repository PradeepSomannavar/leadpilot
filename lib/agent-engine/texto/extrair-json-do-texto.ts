
const NOTHING = Symbol("nao-achou-json");

function tryParse(text: string): unknown | typeof NOTHING {
  const t = text.trim();
  if (t === "") return NOTHING;
  try {
    return JSON.parse(t) as unknown;
  } catch {
    return NOTHING;
  }
}


function topLevelBlocks(text: string): string[] {
  const blocks: string[] = [];
  let i = 0;
  const n = text.length;
  while (i < n) {
    if (text[i] !== "{") {
      i++;
      continue;
    }
    let opened = 0;
    let asString = false;
    let escaped = false;
    let closedOutside = false;
    for (let j = i; j < n; j++) {
      const ch = text[j];
      if (asString) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') asString = false;
        continue;
      }
      if (ch === '"') {
        asString = true;
        continue;
      }
      if (ch === "{") opened++;
      else if (ch === "}") {
        opened--;
        if (opened === 0) {
          blocks.push(text.slice(i, j + 1));
          i = j + 1;
          closedOutside = true;
          break;
        }
      }
    }


    if (!closedOutside) i = n;
  }
  return blocks;
}


export function extractJsonFromText(text: string): unknown | null {

  const integer = tryParse(text);
  if (integer !== NOTHING) return integer;


  for (const block of topLevelBlocks(text)) {
    const value = tryParse(block);
    if (value !== NOTHING) return value;
  }
  return null;
}

export function extractJsonObjectFromText(text: string): Record<string, unknown> | null {
  const value = extractJsonFromText(text);
  if (isObject(value)) return value;
  for (const block of topLevelBlocks(text)) {
    const v = tryParse(block);
    if (isObject(v)) return v;
  }
  return null;
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
