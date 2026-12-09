import { useState } from 'react'
import { useEventStore } from '@/stores/eventStore'
import { DietView } from '@/components/stats/charts/DietView'
import { useReviewQuery } from '@/components/stats/charts/useReviewQuery'

export function DietModeView() {
  const { date, setDate } = useReviewQuery()
  const rangeEvents = useEventStore((state) => state.rangeEvents)
  const [mode, setMode] = useState<'timeline' | 'frequency'>('timeline')

  return (
    <DietView
      rangeEvents={rangeEvents}
      anchorDate={date}
      mode={mode}
      onModeChange={setMode}
      onAnchorChange={setDate}
    />
  )
}
