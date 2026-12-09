import { describe, it, expect } from 'vitest'
import { normalizeEventNote, EVENT_NOTE_MAX_LENGTH } from '../eventNote'

describe('normalizeEventNote', () => {
  it('trims surrounding whitespace', () => {
    expect(normalizeEventNote('  写完了初稿  ')).toBe('写完了初稿')
  })

  it('returns undefined for blank input so callers can clear the note', () => {
    expect(normalizeEventNote('')).toBeUndefined()
    expect(normalizeEventNote('   \n\t ')).toBeUndefined()
  })

  it('keeps inner line breaks', () => {
    expect(normalizeEventNote('第一行\n第二行')).toBe('第一行\n第二行')
  })

  it('caps the note at the max length', () => {
    const long = 'a'.repeat(EVENT_NOTE_MAX_LENGTH + 20)
    expect(normalizeEventNote(long)).toHaveLength(EVENT_NOTE_MAX_LENGTH)
  })
})
