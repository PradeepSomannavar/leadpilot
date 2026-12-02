
export interface ChangelogSection {
  version: string;
  body: string;
  requiresAttention: string | null;
}

export const CHANGELOG_MAX_BYTES = 64_000;

const VERSION_HEADING = /^##\s+\[([^\]]+)\]/;
const ATTENTION_HEADING = /^(#{2,4}\s+)?(\*{1,2})?⚠️?\s*Requer atenção(\*{1,2})?$/i;

function normalize(version: string): string {
  return version.trim().replace(/^v/i, "");
}

export function extractChangelogSection(raw: string, version: string): ChangelogSection | null {
  const wanted = normalize(version);
  if (!raw || !wanted) return null;

  const lines = raw.split("\n");
  let start = -1;
  let end = lines.length;

  for (let i = 0; i < lines.length; i++) {
    const match = VERSION_HEADING.exec(lines[i] ?? "");
    if (!match) continue;
    if (start === -1) {
      if (normalize(match[1] ?? "") === wanted) start = i + 1;
    } else {
      end = i;
      break;
    }
  }

  if (start === -1) return null;

  return mountSection(lines, start, end, wanted);
}

function mountSection(
  lines: readonly string[],
  start: number,
  end: number,
  versionLocal: string,
): ChangelogSection {
  const bodyLines = lines.slice(start, end);
  const attention = findAttentionRange(bodyLines);

  const bodyWithoutAttention = attention
    ? [...bodyLines.slice(0, attention.start), ...bodyLines.slice(attention.end)]
    : bodyLines;
  const body = cleanBody(bodyWithoutAttention.join("\n").trim());

  const requiresAttention = attention
    ? cleanBody(bodyLines.slice(attention.start + 1, attention.end).join("\n").trim()) || null
    : null;

  return { version: versionLocal, body, requiresAttention };
}

export interface ChangelogRange {
  secoes: ChangelogSection[];
  completa: boolean;
}

export function extractChangelogRange(
  raw: string,
  target: string,
  installed: string,
): ChangelogRange {
  const empty: ChangelogRange = { secoes: [], completa: false };
  if (!raw || !target) return empty;

  const lines = raw.split("\n");
  const headers: Array<{ rotulo: string; i: number }> = [];
  lines.forEach((row, i) => {
    const m = VERSION_HEADING.exec(row);
    if (m) headers.push({ rotulo: normalize(m[1] ?? ""), i });
  });

  const iTarget = headers.findIndex((c) => c.rotulo === normalize(target));
  if (iTarget === -1) return empty;

  const iInst = headers.findIndex((c) => c.rotulo === normalize(installed));

  let endLocal: number;
  let complete: boolean;
  if (iInst === -1) {
    endLocal = headers.length;
    complete = false;
  } else if (iInst === iTarget) {
    return { secoes: [], completa: true };
  } else if (iInst < iTarget) {
    endLocal = iTarget + 1;
    complete = true;
  } else {
    endLocal = iInst;
    complete = true;
  }

  const sections = headers.slice(iTarget, endLocal).map((c, k, arr) => {
    const next = arr[k + 1]?.i ?? headers[iTarget + arr.length]?.i ?? lines.length;
    return mountSection(lines, c.i + 1, next, c.rotulo);
  });

  return { secoes: sections, completa: complete };
}

function cleanBody(body: string): string {
  const lines = body.split("\n");
  while (lines.length > 0) {
    const lastLine = lines[lines.length - 1];
    if (lastLine && /^\[.+\]:\s+https?:\/\//.test(lastLine)) {
      lines.pop();
    } else {
      break;
    }
  }
  return lines.join("\n").trim();
}

export function markdownParaTextoSimples(text: string): string {
  return text
    .split("\n")
    .map((rowLocal) => {
      let l = rowLocal.replace(/^#{1,6}\s+/, "");
      l = l.replace(/^[-*]\s+/, "• ");
      l = l.replace(/\*\*([^*]+)\*\*/g, "$1");
      l = l.replace(/__([^_]+)__/g, "$1");
      l = l.replace(/`([^`]+)`/g, "$1");
      l = l.replace(/(?<!\*)(?<!\w)\*([^*\n]+)\*(?!\*)(?!\w)/g, "$1");
      l = l.replace(/(?<!_)(?<!\w)_([^_\n]+)_(?!_)(?!\w)/g, "$1");
      return l;
    })
    .join("\n");
}

function findAttentionRange(bodyLines: string[]): { start: number; end: number } | null {
  const start = bodyLines.findIndex((line) => ATTENTION_HEADING.test(line.trim()));
  if (start === -1) return null;

  const rest = bodyLines.slice(start + 1);
  const nextHeading = rest.findIndex((line) => /^#{2,4}\s/.test(line));
  const end = nextHeading === -1 ? bodyLines.length : start + 1 + nextHeading;
  return { start, end };
}
