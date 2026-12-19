import { describe, expect, it } from 'vitest'
import { allocateTime } from '../timeShares'

const event = (startTime: number, endTime: number) => Object.freeze({ startTime, endTime })

describe('allocateTime', () => {
  it('shares each segment among its events and returns results in input order', () => {
    const events = Object.freeze([event(4, 10), event(0, 8), event(2, 5)])
    // Concurrency from 0 to 10: 1, 2, 3, 2, 1.
    const shares = allocateTime(events)
    expect(shares[0]).toBeCloseTo(2 + 3 / 2 + 1 / 3)
    expect(shares[1]).toBeCloseTo(2 + 2 / 2 + 1 / 3 + 3 / 2)
    expect(shares[2]).toBeCloseTo(2 / 2 + 1 / 3)
    expect(shares.reduce((sum, share) => sum + share, 0)).toBeCloseTo(10)
  })

  it('supports either clipping bound and keeps zero shares for empty intervals', () => {
    const events = [event(0, 8), event(4, 8), event(8, 10), event(3, 3), event(9, 7)]
    expect(allocateTime(events, 4, 8)).toEqual([2, 2, 0, 0, 0])
    expect(allocateTime(events, 4)).toEqual([2, 2, 2, 0, 0])
    expect(allocateTime(events, undefined, 4)).toEqual([4, 0, 0, 0, 0])
    expect(allocateTime(events, 8, 4)).toEqual([0, 0, 0, 0, 0])
    expect(allocateTime([])).toEqual([])
  })
})
