import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { TimeGrid } from '@/components/calendar/TimeGrid'
import './week-slide.css'

interface WeekSlideProps {
  week: number
  ready: boolean
  pending: boolean
  children: (active: boolean) => ReactNode
}

/** Keep the last committed week mounted until the incoming week has data. */
export function WeekSlide({ week, ready, pending, children }: WeekSlideProps) {
  const currentRef = useRef<HTMLDivElement>(null)
  const outgoingRef = useRef<HTMLDivElement>(null)
  const hasPresented = useRef(false)
  const [frame, setFrame] = useState({ week, children, ready })
  const [outgoing, setOutgoing] = useState<typeof frame | null>(null)

  useLayoutEffect(() => {
    // Finish the current slide, then go straight to the latest loaded week.
    // Rapid navigation never stacks panes or interrupts a half-finished slide.
    if (outgoing) return
    if (week !== frame.week && ready && frame.ready && hasPresented.current &&
      !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setOutgoing(frame)
    }
    if (week !== frame.week || ready !== frame.ready || children !== frame.children) {
      setFrame({ week, children, ready })
    }
    if (ready && !pending) hasPresented.current = true
  }, [week, ready, pending, children, frame, outgoing])

  useLayoutEffect(() => {
    if (!outgoing) return
    const current = currentRef.current
    const old = outgoingRef.current
    if (!current || !old) return
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    if (media.matches || typeof current.animate !== 'function') {
      setOutgoing(null)
      return
    }

    const direction = frame.week > outgoing.week ? 1 : -1
    const axisWidth = current.querySelector('.week-grid')?.firstElementChild?.getBoundingClientRect().width ?? 0
    const width = current.getBoundingClientRect().width
    const distance = width - axisWidth
    const options: KeyframeAnimationOptions = { duration: 280, easing: 'cubic-bezier(0.22, 0.61, 0.36, 1)', fill: 'both' }
    const incomingAnimation = current.animate([
      { transform: `translateX(${direction * distance}px)` },
      { transform: 'translateX(0)' },
    ], options)
    const outgoingAnimation = old.animate([
      { transform: 'translateX(0)' },
      { transform: `translateX(${-direction * distance}px)` },
    ], options)
    const finish = () => setOutgoing(null)
    incomingAnimation.addEventListener('finish', finish)
    media.addEventListener('change', finish)
    return () => {
      incomingAnimation.removeEventListener('finish', finish)
      media.removeEventListener('change', finish)
      incomingAnimation.cancel()
      outgoingAnimation.cancel()
    }
  }, [outgoing, frame.week])

  return (
    <div className="week-slide" data-week={frame.week} data-transitioning={outgoing ? 'true' : undefined}>
      <div className="week-slide-axis" aria-hidden="true"><TimeGrid /></div>
      <div className="week-slide-viewport">
        {outgoing && (
          <div ref={outgoingRef} className="week-slide-pane week-slide-outgoing" aria-hidden="true" inert>
            {outgoing.children(false)}
          </div>
        )}
        <div ref={currentRef} className="week-slide-pane" inert={!ready || pending || !!outgoing || frame.week !== week}>
          {frame.children(true)}
        </div>
      </div>
    </div>
  )
}
