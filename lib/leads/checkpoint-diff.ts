
export interface CheckpointContent {
  commitments: string[];
  objections: string[];
  next_action: string | null;
  rolling_summary: string | null;
}

export interface CheckpointDiff {
  emit: boolean;

  addedCommitments: string[];

  addedObjections: string[];
  nextActionChanged: boolean;

  reason: string;
}


export function diffCheckpoint(
  previous: CheckpointContent | null,
  current: CheckpointContent,
): CheckpointDiff {
  const beforeCommit = new Set(normalize(previous?.commitments));
  const beforeObj = new Set(normalize(previous?.objections));

  const addedCommitments = dedup(current.commitments).filter((c) => !beforeCommit.has(key(c)));
  const addedObjections = dedup(current.objections).filter((o) => !beforeObj.has(key(o)));

  const beforeAction = text(previous?.next_action);
  const currentAction = text(current.next_action);
  const nextActionChanged = currentAction !== "" && currentAction !== beforeAction;

  const emit = addedCommitments.length > 0 || addedObjections.length > 0 || nextActionChanged;

  return {
    emit,
    addedCommitments,
    addedObjections,
    nextActionChanged,
    reason: emit
      ? reason(addedObjections, addedCommitments, nextActionChanged, current.next_action)
      : previous === null
        ? "first checkpoint without a commitment, objection, or next action"
        : "only rewrote the summary — doesn't change what to do next",
  };
}


function reason(
  objections: string[],
  commitments: string[],
  changedAction: boolean,
  nextAction: string | null,
): string {
  const parts: string[] = [];
  if (objections.length === 1) parts.push(`New objection: ${objections[0]}`);
  else if (objections.length > 1) parts.push(`${objections.length} new objections: ${objections.join("; ")}`);

  if (commitments.length === 1) parts.push(`New appointment: ${commitments[0]}`);
  else if (commitments.length > 1)
    parts.push(`${commitments.length} new appointments: ${commitments.join("; ")}`);

  if (changedAction && nextAction) parts.push(`Next action: ${nextAction}`);
  return parts.join(" · ");
}


function key(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

function text(value: string | null | undefined): string {
  return (value ?? "").trim();
}

function normalize(list: string[] | null | undefined): string[] {
  return (list ?? []).filter((v) => typeof v === "string").map(key);
}


function dedup(list: string[] | null | undefined): string[] {
  const seenItems = new Set<string>();
  const output: string[] = [];
  for (const item of list ?? []) {
    if (typeof item !== "string") continue;
    const clean = item.trim();
    if (clean === "") continue;
    const k = key(clean);
    if (seenItems.has(k)) continue;
    seenItems.add(k);
    output.push(clean);
  }
  return output;
}
