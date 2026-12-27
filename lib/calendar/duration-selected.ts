
export const MIN_DURATION_MIN = 5;

export const MAX_DURATION_MIN = 1440;

export function isSelectedDurationValid(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= MIN_DURATION_MIN &&
    value <= MAX_DURATION_MIN
  );
}
