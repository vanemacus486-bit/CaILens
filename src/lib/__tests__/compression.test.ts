import { describe, expect, it } from 'vitest'
import { compressData, decompressData } from '../cailensExport'

describe('backup gzip streams', () => {
  it.each(['', '中文日程 🍜\n睡眠记录', 'large snapshot '.repeat(30_000)])('round-trips empty, Unicode and large snapshots (%#)', async (text) => {
    const compressed = await compressData(text)
    expect(Array.from(compressed.slice(0, 2))).toEqual([0x1f, 0x8b])
    await expect(decompressData(compressed)).resolves.toBe(text)
  })

  it('rejects malformed gzip through the returned promise', async () => {
    await expect(decompressData(new Uint8Array([1, 2, 3, 4]))).rejects.toThrow()
  })

  it('rejects a truncated backup instead of leaving a detached writer rejection', async () => {
    const compressed = await compressData('snapshot contents')
    await expect(decompressData(compressed.slice(0, -5))).rejects.toThrow()
  })
})
