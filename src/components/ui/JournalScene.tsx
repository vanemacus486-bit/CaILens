import type { TypedEventData } from '@/domain/event'
import note from '@/assets/illustrations/journal-note.webp'
import meal from '@/assets/illustrations/journal-meal.webp'
import hygiene from '@/assets/illustrations/journal-hygiene.webp'
import sleep from '@/assets/illustrations/journal-sleep.webp'
import './JournalScene.css'

type Scene = 'note' | TypedEventData['type']
const scenes = { note, meal, hygiene, sleep } satisfies Record<Scene, string>

/** The surrounding card supplies the label. Keep the slot stable as a draft changes type. */
export function JournalScene({ scene, compact = false }: { scene: Scene; compact?: boolean }) {
  return (
    <div className="journal-scene" data-scene={scene} data-compact={compact || undefined} aria-hidden="true">
      <img key={scene} src={scenes[scene]} draggable={false} alt="" />
    </div>
  )
}
