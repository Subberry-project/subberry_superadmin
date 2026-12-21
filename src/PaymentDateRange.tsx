import { useEffect, useId, useRef, useState } from 'react'
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react'
import { monthRange, reportMonths } from './services/paymentReports'

const shortDate = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'UTC' })
const monthName = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const label = (day: string) => day ? shortDate.format(new Date(day)) : ''

export function PaymentDateRange({ from, to, onApply }: {
  from: string; to: string; onApply: (start: string, end: string) => void
}) {
  const id = useId()
  const wrapper = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [start, setStart] = useState(from)
  const [end, setEnd] = useState(to)
  const { current, previous } = reportMonths(new Date())
  const [month, setMonth] = useState(current)
  const first = new Date(month + '-01')
  const days = Number(monthRange(month).to.slice(-2))

  useEffect(() => {
    if (!open) return
    const outside = (event: Event) => {
      if (!wrapper.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
    }
  }, [open])

  function close() {
    setOpen(false)
    trigger.current?.focus()
  }
  function apply(a: string, b: string) {
    onApply(a, b)
    close()
  }
  function move(offset: number) {
    const date = new Date(first)
    date.setUTCMonth(date.getUTCMonth() + offset)
    setMonth(date.toISOString().slice(0, 7))
  }
  function select(day: string) {
    if (!start || end) {
      setStart(day)
      setEnd('')
    } else {
      setStart(day < start ? day : start)
      setEnd(day < start ? start : day)
    }
  }

  return <div className="payment-range" ref={wrapper} onKeyDown={(event) => {
    if (event.key === 'Escape' && open) close()
  }}>
    <span>Date Range</span>
    <button type="button" className="range-trigger" ref={trigger} aria-expanded={open}
      aria-haspopup="dialog" aria-controls={open ? id : undefined} onClick={() => {
        setStart(from)
        setEnd(to)
        setMonth((from || to).slice(0, 7) || current)
        setOpen(!open)
      }}>
      <CalendarDays size={16} aria-hidden="true" />
      {from || to ? [label(from), label(to)].filter(Boolean).join(' – ') : 'All Time'}
      <ChevronDown size={15} aria-hidden="true" />
    </button>
    {open && <div className="range-popup" id={id} role="dialog" aria-label="Date Range">
      <div className="range-month">
        <button type="button" aria-label="Previous month" onClick={() => move(-1)}><ChevronLeft size={17} /></button>
        <strong aria-live="polite">{monthName.format(first)}</strong>
        <button type="button" aria-label="Next month" onClick={() => move(1)}><ChevronRight size={17} /></button>
      </div>
      <div className="range-days">
        {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map((name) => <span key={name}>{name}</span>)}
        {Array.from({ length: days }, (_, index) => {
          const day = month + '-' + String(index + 1).padStart(2, '0')
          return <button type="button" key={day} aria-label={label(day)}
            style={index === 0 ? { gridColumnStart: first.getUTCDay() + 1 } : undefined}
            aria-pressed={day === start || day === end} data-between={day > start && day < end}
            onClick={() => select(day)}>{index + 1}</button>
        })}
      </div>
      <div className="range-selection" aria-live="polite">{label(start) || 'Start date'} – {label(end) || 'End date'}</div>
      <div className="range-shortcuts">
        <button type="button" onClick={() => apply('', '')}>All Time</button>
        {[current, previous].map((value, index) => <button type="button" key={value} onClick={() => {
          const range = monthRange(value)
          apply(range.from, range.to)
        }}>{index ? 'Last Month' : 'This Month'}</button>)}
      </div>
      <div className="range-actions">
        <button type="button" onClick={close}>Cancel</button>
        <button type="button" disabled={!start || !end || start > end} onClick={() => apply(start, end)}>Apply</button>
      </div>
    </div>}
  </div>
}
