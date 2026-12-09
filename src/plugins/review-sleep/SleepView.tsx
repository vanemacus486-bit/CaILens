import { useCallback, useState } from 'react'
import { addMonths, addYears } from 'date-fns'
import { useEventStore } from '@/stores/eventStore'
import { SleepScatterChart } from '@/components/stats/charts/SleepScatterChart'
import { StatsHeader } from '@/components/stats/charts/StatsHeader'
import { useReviewQuery } from '@/components/stats/charts/useReviewQuery'

const SEGMENTS = [
  { id: 'month', label: '月' },
  { id: 'quarter', label: '季' },
  { id: 'year', label: '年' },
]

type Mode = 'month' | 'quarter' | 'year'

export function SleepView() {
  const { viewAnchor, setDate } = useReviewQuery()
  const rangeEvents = useEventStore((s) => s.rangeEvents)
  const [mode, setMode] = useState<Mode>('month')

  const year = viewAnchor.getFullYear()
  const month = viewAnchor.getMonth()
  const subtitle = mode === 'quarter'
    ? `${year} 年 · Q${Math.floor(month / 3) + 1}`
    : mode === 'year'
      ? `${year} 年`
      : `${year} 年 ${month + 1} 月`

  const onChange = useCallback((id: string) => setMode(id as Mode), [])

  const step = useCallback((dir: -1 | 1) => {
    if (mode === 'year') setDate(addYears(viewAnchor, dir))
    else if (mode === 'quarter') setDate(addMonths(viewAnchor, dir * 3))
    else setDate(addMonths(viewAnchor, dir))
  }, [mode, viewAnchor, setDate])

  return (
    <>
      <StatsHeader
        title="睡眠"
        subtitle={subtitle}
        segments={SEGMENTS}
        value={mode}
        onChange={onChange}
        onStep={step}
        stepLabel={mode === 'year'
          ? { prev: '上一年', next: '下一年' }
          : mode === 'quarter'
            ? { prev: '上一季', next: '下一季' }
            : { prev: '上一月', next: '下一月' }}
      />
      <SleepScatterChart
        rangeEvents={rangeEvents}
        anchorDate={viewAnchor}
        viewMode={mode}
        onViewModeChange={setMode}
      />
    </>
  )
}
