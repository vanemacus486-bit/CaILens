/** Each active event earns 1/N of elapsed time. Snapshot the cumulative
 * credit at each boundary so even fully overlapping histories cost O(n log n).
 * Output is milliseconds in input order. Events are never modified. */
export function allocateTime(events, start = -Infinity, end = Infinity) {
  const shares = Array(events.length).fill(0)
  const boundaries = []
  events.forEach((event, index) => {
    const from = Math.max(start, event.startTime)
    const to = Math.min(end, event.endTime)
    if (to > from && Number.isFinite(from) && Number.isFinite(to)) {
      boundaries.push({ time: from, index, delta: 1 }, { time: to, index, delta: -1 })
    }
  })
  boundaries.sort((a, b) => a.time - b.time || a.delta - b.delta)
  let active = 0, previous = 0, credit = 0
  for (const { time, index, delta } of boundaries) {
    if (active) credit += (time - previous) / active
    else credit = 0
    shares[index] -= delta * credit
    previous = time
    active += delta
  }
  return shares
}
