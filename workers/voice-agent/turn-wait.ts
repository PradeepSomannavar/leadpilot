



export const TURN_WAITS = ["low", "medium", "high", "auto"] as const;
export type TurnWait = (typeof TURN_WAITS)[number];

export const DEFAULT_TURN_WAIT: TurnWait = "low";

export function turnWait(value: string | undefined): TurnWait {
  const normalizado = value?.trim().toLowerCase() ?? "";
  return (TURN_WAITS as readonly string[]).includes(normalizado)
    ? (normalizado as TurnWait)
    : DEFAULT_TURN_WAIT;
}
