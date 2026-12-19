/** Per-event milliseconds in input order, after clipping to [start, end). */
export function allocateTime<T extends { startTime: number; endTime: number }>(
  events: readonly T[], start?: number, end?: number,
): number[]
