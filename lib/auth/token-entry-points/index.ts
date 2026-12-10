
import { CONFIGURATION_PATTERNS } from "./settings";
import { READ_PATTERNS } from "./read";
import { OPERATION_PATTERNS } from "./operations";
import { tokenPort, type PortPattern } from "./entry-point";

export { UUID_PATTERN, patternPath, tokenPort, type PortPattern } from "./entry-point";

export const PORT_PATTERNS: readonly PortPattern[] = [
  ...CONFIGURATION_PATTERNS,
  ...OPERATION_PATTERNS,
  ...READ_PATTERNS,
];

export const TOKEN_PORTS: RegExp[] = PORT_PATTERNS.map(tokenPort);
