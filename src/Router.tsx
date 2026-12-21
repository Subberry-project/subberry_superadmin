import { useEffect, useState } from 'react'
import { onIdTokenChanged } from 'firebase/auth'
import { Navigate, Route, Routes } from 'react-router-dom'
import App from './App'
import { AdminLayout } from './AdminLayout'
import { pages } from './adminPages'
import { useBankQueue } from './useBankQueue'
import { auth } from './services/firebase'
import { firebaseError, loadBusinessApplications, loadInitialApplications, watchPendingChanges } from './services/businessApplications'
import type { BusinessApplication } from './services/businessApplications'

type Access =
  | { kind: 'checking' }
  | { kind: 'signed-out' }
  | { kind: 'denied'; error: string }
  | { kind: 'allowed'; email: string; fullName: string; applications: BusinessApplication[]; queueError?: string }

export default function Router() {
  const [access, setAccess] = useState<Access>({ kind: 'checking' })

  useEffect(() => {
    let revision = 0
    let authorizedUid: string | undefined
    const unsubscribe = onIdTokenChanged(auth, (user) => {
      const current = ++revision
      if (!user) {
        authorizedUid = undefined
        setAccess({ kind: 'signed-out' })
        return
      }

      // Validate claims on every token change before requesting queue data.
      if (authorizedUid !== user.uid) setAccess({ kind: 'checking' })
      void user.getIdTokenResult().then(({ claims }) => {
        if (user.isAnonymous || claims.role !== 'Super Admin' || claims.isActive !== true) {
          throw new Error('An active Super Admin account is required.')
        }
        return loadInitialApplications()
      }).then((queue) => {
        if (current === revision) {
          authorizedUid = user.uid
          setAccess({ kind: 'allowed', email: user.email ?? '', fullName: user.displayName?.trim() ?? '', ...queue })
        }
      }).catch((error) => {
        if (current === revision) {
          authorizedUid = undefined
          setAccess({ kind: 'denied', error: firebaseError(error) })
        }
      })
    })

    return () => {
      revision++
      unsubscribe()
    }
  }, [])

  const allowed = access.kind === 'allowed'
  const retryQueue = allowed && /^functions\/(internal|unavailable|deadline-exceeded):/.test(access.queueError ?? '')
  const bankQueue = useBankQueue(allowed ? auth.currentUser?.uid : undefined)
  useEffect(() => {
    if (!allowed) return
    const user = auth.currentUser
    let revision = 0
    let active = true
    function refresh() {
      const current = ++revision
      void loadBusinessApplications().then((applications) => {
        if (active && current === revision && auth.currentUser === user) {
          setAccess((previous) => previous.kind === 'allowed' ? { ...previous, applications, queueError: undefined } : previous)
        }
      }).catch((error) => {
        if (active && current === revision && auth.currentUser === user) {
          setAccess((previous) => previous.kind === 'allowed' ? { ...previous, queueError: firebaseError(error) } : previous)
        }
      })
    }
    const unsubscribe = watchPendingChanges(refresh, refresh)
    const retry = retryQueue ? window.setInterval(() => {
      if (!document.hidden) refresh()
    }, 30000) : undefined
    window.addEventListener('focus', refresh)
    window.addEventListener('subberry-review-saved', refresh)
    return () => {
      active = false
      window.clearInterval(retry)
      unsubscribe()
      window.removeEventListener('focus', refresh)
      window.removeEventListener('subberry-review-saved', refresh)
    }
  }, [allowed, retryQueue])

  if (access.kind === 'checking') {
    return <main className="admin-content"><p role="status">Checking Super Admin access…</p></main>
  }

  return <Routes>
    <Route path="/" element={access.kind === 'allowed' ? <Navigate to="/dashboard" replace /> :
      <App accessError={access.kind === 'denied' ? access.error : ''} />} />
    <Route path="/login" element={<Navigate to="/" replace />} />
    {pages.flatMap((page) => (page.path === '/businesses' ? [page.path, '/businesses/:businessId']
      : page.path.endsWith('-queries') ? [page.path, page.path + '/:ticketId']
      : page.path === '/customers' ? [page.path, '/customers/:customerId']
        : page.path === '/membership-plans' ? ['/membership-plans/:businessId?']
          : page.path === '/transactions' ? ['/transactions/:transactionId?', '/transactions/monthly-summary', '/transactions/business/:businessId'] : [page.path])
      .map((path) => <Route key={path} path={path} element={access.kind === 'allowed'
      ? <AdminLayout page={page} email={access.email} fullName={access.fullName} applications={access.applications} queueError={access.queueError} bankQueue={bankQueue}
        onProfileUpdated={(fullName, email) => {
          setAccess((current) => current.kind === 'allowed' ? { ...current, fullName, email } : current)
        }} onReviewed={(businessId) => {
        setAccess((current) => current.kind === 'allowed' ? {
          ...current,
          applications: current.applications.filter((application) => application.businessId !== businessId),
        } : current)
        window.dispatchEvent(new Event('subberry-review-saved'))
      }} />
      : access.kind === 'signed-out' ? <App accessError="" /> : <Navigate to="/" replace />} />))}
    <Route path="*" element={<Navigate to="/" replace />} />
  </Routes>
}
