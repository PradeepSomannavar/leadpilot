import { posix } from "node:path";

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const contains = (parent, child) => child === parent || child.startsWith(parent + "/");

// The driver snapshots sources and prepares writes before any git mv.
export function assertIndependentMoves(moves) {
  for (let i = 0; i < moves.length; i++) {
    for (let j = 0; j < i; j++) {
      const a = moves[j];
      const b = moves[i];
      if ([a.from, a.to].some((p) =>
        [b.from, b.to].some((q) => contains(p, q) || contains(q, p)))) {
        throw new Error(
          `dependent or overlapping moves: ${a.from} -> ${a.to}; ${b.from} -> ${b.to}. ` +
          "Split these into sequential chunks and reload the tree between chunks.",
        );
      }
    }
  }
}

export function mapMovedPath(base, moves) {
  for (const m of moves) {
    if (m.isFile) {
      if (base === m.from) return m.to;
      if (base === m.fromNoExt) return m.toNoExt;
    } else if (contains(m.from, base)) {
      return m.to + base.slice(m.from.length);
    }
  }
  return null;
}

export function rewriteModuleSpecifiers(src, rel, moves) {
  const relNew = mapMovedPath(rel, moves) ?? rel;
  const SPEC =
    /(\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|\bvi\.(?:mock|doMock|unmock|importActual|importMock)\s*\(\s*|\bimport\s+)(["'])([^"'\n]+)\2/g;
  let changes = 0;
  const text = src.replace(SPEC, (all, pre, q, spec) => {
    let base;
    if (spec.startsWith("@/")) base = spec.slice(2);
    else if (spec.startsWith(".")) base = posix.normalize(posix.join(posix.dirname(rel), spec));
    else return all;
    const mapped = mapMovedPath(base, moves);
    if (spec.startsWith("@/")) {
      if (!mapped) return all;
      changes++;
      return `${pre}${q}@/${mapped}${q}`;
    }
    const target = mapped ?? base;
    if (!mapped && relNew === rel) return all;
    let r = posix.relative(posix.dirname(relNew), target);
    if (!r.startsWith(".")) r = "./" + r;
    if (r === spec) return all;
    changes++;
    return `${pre}${q}${r}${q}`;
  });
  return { text, changes };
}

export function createPathInventory(files) {
  const paths = new Set();
  for (const file of files) {
    paths.add(file);
    paths.add(file.replace(/\.(tsx?|mjs|cjs|js|jsx)$/, ""));
    let parent = posix.dirname(file);
    while (parent !== ".") {
      paths.add(parent);
      parent = posix.dirname(parent);
    }
  }
  return paths;
}

function isTrackedReference(candidate, inventory) {
  // A branch such as triagem/1058-comportamento is qualified, but not a
  // filesystem path. Require the whole reference, not just its mapped parent.
  if (inventory.has(candidate) || inventory.has(candidate.replace(/\/$/, ""))) return true;
  const wildcard = candidate.search(/[*?{[]/);
  if (wildcard < 0) return false;
  const prefix = candidate.slice(0, wildcard);
  return prefix.length > 0 && [...inventory].some((path) => path.startsWith(prefix));
}

export function rewritePathReferences(src, moves, inventory = new Set(), rel = null) {
  const PRE = String.raw`(?<=^|[\s"'\x60(\[{=:,|>*]|@/|\./)`;
  let changes = 0;
  let text = src;
  for (const m of moves) {
    const variants = [[m.from, m.to]];
    if (m.isFile && m.fromNoExt !== m.from) variants.push([m.fromNoExt, m.toNoExt]);
    for (const [from, to] of variants) {
      const re = new RegExp(PRE + escRe(from) + String.raw`(?=$|[/\s"'\x60)\]},:;#.?*])`, "gm");
      text = text.replace(re, (match, offset, whole) => {
        // A bare directory word is not evidence of a filesystem reference.
        // join(ROOT, "curso", ...) and similar split paths require manual repair.
        const prefix = whole.slice(0, offset).match(/(?:@\/|(?:\.\.?\/)+)$/)?.[0] ?? "";
        const qualified = from.includes("/") || prefix || whole[offset + match.length] === "/" ||
          (m.isFile && from === m.from && /\.[a-z0-9]+$/i.test(from));
        if (!qualified) return match;

        // Do not rewrite a path embedded anywhere in a URL (including query
        // values), an absolute route, or an escaped/Windows path.
        const left = whole.slice(0, offset).match(/[^\s"'`<>]*$/)?.[0] ?? "";
        const right = whole.slice(offset).match(/^[^\s"'`<>]*/)?.[0] ?? "";
        const token = left + right;
        if (/[a-z][a-z0-9+.-]*:\/\//i.test(token) ||
            /^(?:\/|[a-z][a-z0-9+.-]*:)/i.test(token) || token.includes("\\")) return match;

        // Quoted dictionary keys are contracts, even when they resemble paths.
        const quote = whole[offset - prefix.length - 1];
        if (quote === '"' || quote === "'") {
          const end = whole.indexOf(quote, offset);
          if (end >= 0 && /^\s*:/.test(whole.slice(end + 1))) return match;
        }
        const candidate = whole.slice(offset).match(/^[^\s"'`<>(){},;:#\\]+/)?.[0] ?? "";
        let physicalPath = candidate;
        if (prefix && prefix !== "@/") {
          // Relative references belong to their source file, not the repo root.
          // A local ./extensoes must not match the unrelated root extensoes/.
          if (!rel) return match;
          physicalPath = posix.normalize(posix.join(posix.dirname(rel), prefix, candidate));
          const mapped = mapMovedPath(physicalPath, [m]);
          const relNew = mapMovedPath(rel, moves) ?? rel;
          const replacementPath = posix.normalize(posix.join(
            posix.dirname(relNew), prefix, to + candidate.slice(from.length),
          ));
          // Leave rebasing/ambiguous cases to the module stage or manual repair.
          if (!mapped || mapped !== replacementPath) return match;
        }
        if (!isTrackedReference(physicalPath, inventory)) return match;
        changes++;
        return to;
      });
    }
  }
  return { text, changes };
}
