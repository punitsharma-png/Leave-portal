const UNIT_SECONDS: Record<string, number> = { s: 1, m: 60, h: 3600, d: 86_400 };

/** Parses "900", "45s", "15m", "12h" or "7d" into whole seconds. */
export function parseDurationSeconds(value: string): number {
  const match = /^(\d+)\s*([smhd]?)$/.exec(value.trim());
  if (!match) throw new Error(`Invalid duration "${value}" (use e.g. 900, 15m, 12h, 7d)`);
  const [, amount, unit] = match;
  const seconds = Number(amount) * (unit ? UNIT_SECONDS[unit] : 1);
  if (seconds <= 0) throw new Error(`Duration "${value}" must be positive`);
  return seconds;
}
