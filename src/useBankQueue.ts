import { useEffect, useState } from 'react'
import { firebaseError, loadBusinessBankReviews, watchBankChanges } from './services/businessApplications'
import type { BankReviewSummary } from './services/businessApplications'

export type BankQueue = {
  requests?: BankReviewSummary[]
  error?: string
  refresh: () => void
  reviewed: (request: BankReviewSummary) => void
}

export function useBankQueue(uid?: string) {
  const [queue, setQueue] = useState<BankQueue & { uid: string }>()
  useEffect(() => {
    if (!uid) return
    let active = true
    let revision = 0
    let timer: number | undefined
    let requests: BankReviewSummary[] | undefined

    function reviewed(request: BankReviewSummary) {
      if (!active) return
      requests = requests?.filter((row) =>
        row.businessId !== request.businessId || row.reference !== request.reference)
      publish()
      refresh()
    }
    function publish(error?: string) {
      if (active && uid) setQueue({ uid, requests, error, refresh, reviewed })
    }
    async function refresh() {
      window.clearTimeout(timer)
      timer = undefined
      if (!active) return
      const current = ++revision
      try {
        const next = await loadBusinessBankReviews()
        if (current !== revision) return
        requests = next
        publish()
      } catch (error) {
        if (current === revision) publish(firebaseError(error))
      }
    }
    function schedule() {
      if (document.hidden || timer !== undefined) return
      timer = window.setTimeout(() => {
        timer = undefined
        void refresh()
      }, 150)
    }
    const stop = watchBankChanges(schedule)
    schedule()
    // Retain the queue's fallback for changes that only touch private records.
    const interval = window.setInterval(schedule, 15_000)
    window.addEventListener('focus', schedule)
    document.addEventListener('visibilitychange', schedule)
    return () => {
      active = false
      stop()
      window.clearTimeout(timer)
      window.clearInterval(interval)
      window.removeEventListener('focus', schedule)
      document.removeEventListener('visibilitychange', schedule)
    }
  }, [uid])
  return queue?.uid === uid ? queue : undefined
}
