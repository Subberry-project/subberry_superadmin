import { lazy, Suspense, useEffect, useState } from 'react'
import {
  ChevronDown, ChevronRight, LogOut, Menu, PanelLeftClose, PanelLeftOpen,
  UserRound, X,
} from 'lucide-react'
import { Link, NavLink, useMatch } from 'react-router-dom'
import { pages } from './adminPages'
import { BrandMark } from './BrandMark'
import type { AdminPage } from './adminPages'
import { BusinessApprovals } from './BusinessApprovals'
import { Businesses } from './Businesses'
import { CustomerMemberships, Customers } from './Customers'
import { Transactions } from './Transactions'
import { MembershipPlans } from './MembershipPlans'
import { SupportQueries } from './SupportQueries'
import { ActivityLogs } from './ActivityLogs'
import { AdminProfile } from './AdminProfile'
import { signOut } from 'firebase/auth'
import { auth } from './services/firebase'
import type { BusinessApplication } from './services/businessApplications'
import type { BankQueue } from './useBankQueue'
import './AdminLayout.css'
import './PortalTheme.css'

const Dashboard = lazy(() => import('./Dashboard'))

export function AdminLayout({ page, email, fullName, applications, queueError, bankQueue, onReviewed, onProfileUpdated }: {
  bankQueue?: BankQueue
  page: AdminPage; email: string; fullName: string; applications: BusinessApplication[]; queueError?: string; onReviewed: (businessId: string) => void
  onProfileUpdated: (fullName: string, email: string) => void
}) {
  const [collapsed, setCollapsed] = useState(false)
  const pendingCount = applications.length + (bankQueue?.requests?.length ?? 0)
  const [drawer, setDrawer] = useState(false)
  const [profileOpen, setProfileOpen] = useState(false)
  const isCustomerDirectory = useMatch('/customers')
  const isMembershipDetails = useMatch('/membership-plans/:businessId')
  const monthlySummary = useMatch('/transactions/monthly-summary')
  const businessRecords = useMatch('/transactions/business/:businessId')
  const [logoutError, setLogoutError] = useState('')
  const [loggingOut, setLoggingOut] = useState(false)
  const isBusinessPage = page.path === '/business-approvals' || page.path === '/businesses'
  const title = monthlySummary ? 'Monthly Summary' : businessRecords ? 'Complete Business Payment Records'
    : isMembershipDetails ? 'Membership Details' : page.title

  useEffect(() => {
    document.title = `${title} | Subberry Super Admin`
    return () => { document.title = 'Sign in | Subberry Super Admin' }
  }, [title])

  function closeNavigation() {
    setProfileOpen(false)
    setDrawer(false)
  }

  async function logout() {
    setLogoutError('')
    setLoggingOut(true)
    try {
      await signOut(auth)
    } catch {
      setLogoutError('Could not end your session. Please try again.')
    } finally {
      setLoggingOut(false)
    }
  }

  return <div className={`admin-shell${collapsed ? ' sidebar-collapsed' : ''}${drawer ? ' drawer-open' : ''}`}
    onKeyDown={(event) => { if (event.key === 'Escape') closeNavigation() }}>
    {drawer && <button type="button" className="drawer-backdrop" aria-label="Close sidebar" onClick={() => setDrawer(false)} />}
    <aside className="admin-sidebar" id="admin-sidebar">
      <div className="admin-brand">
        <Link to="/dashboard" aria-label="Subberry dashboard" onClick={closeNavigation}>
          <BrandMark size={36} />
          <span className="admin-wordmark">subberry<span className="wordmark-dot">.</span></span>
        </Link>
        <button type="button" className="header-icon desktop-toggle" aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          aria-controls="admin-sidebar" aria-expanded={!collapsed} onClick={() => setCollapsed(!collapsed)}>
          {collapsed ? <PanelLeftOpen size={17} strokeWidth={1.75} /> : <PanelLeftClose size={17} strokeWidth={1.75} />}
        </button>
        <button type="button" className="drawer-close" aria-label="Close sidebar" onClick={() => setDrawer(false)}><X size={17} strokeWidth={1.75} /></button>
      </div>
      <nav aria-label="Admin navigation" className="admin-nav">
        {['Workspace', 'Commerce', 'Support'].map((group) => <div className="nav-group" key={group}>
          <p className="nav-label">{group}</p>
          {pages.filter((item) => item.group === group).map(({ path, title, icon: Icon }) => <NavLink
            key={path} to={path} end={!['/businesses', '/customers', '/membership-plans', '/transactions'].includes(path)}
            className="nav-item" aria-label={path === '/business-approvals' && pendingCount ? `${title}, ${pendingCount} pending` : title} title={title} onClick={closeNavigation}>
            <Icon size={16} strokeWidth={1.75} aria-hidden="true" /><span>{title}</span>
            {path === '/business-approvals' && pendingCount > 0 && <span className="nav-count" aria-live="polite">{pendingCount}</span>}
            <ChevronRight className="nav-chevron" size={14} aria-hidden="true" />
          </NavLink>)}
        </div>)}
      </nav>
    </aside>
    <div className="admin-main">
      <header className="admin-header">
        <button type="button" className="header-icon mobile-toggle" aria-label="Toggle sidebar"
          aria-controls="admin-sidebar" aria-expanded={drawer} onClick={() => setDrawer(!drawer)}><Menu size={18} strokeWidth={1.75} /></button>
        {isCustomerDirectory || page.path === '/activity-logs' ? <h1 className="header-title">{page.title}</h1> :
          <span className="header-title">{page.path === '/dashboard' ? 'Workspace dashboard'
            : page.path === '/customers' ? 'Customer Details' : title}</span>}
        <div className="header-actions">
          <div className="header-control">
            <button type="button" className="profile-trigger" aria-label="Super Admin account" aria-expanded={profileOpen}
              onClick={() => setProfileOpen(!profileOpen)}>
              <span className="admin-avatar"><UserRound size={17} aria-hidden="true" /></span>
              <span className="profile-name">Super Admin</span><ChevronDown size={15} aria-hidden="true" />
            </button>
            {profileOpen && <div className="header-popover">
              {email && <p className="profile-email">{email}</p>}
              <Link to="/admin-profile" onClick={closeNavigation}><UserRound size={17} aria-hidden="true" />Admin Profile</Link>
              <button type="button" onClick={logout} disabled={loggingOut}><LogOut size={17} aria-hidden="true" />Logout</button>
            </div>}
          </div>
        </div>
      </header>
      <main className={page.path === '/dashboard' ? 'admin-content dashboard-content' : 'admin-content'}>
        {logoutError && <p className="admin-error" role="alert">{logoutError}</p>}
        {page.path === '/dashboard' ? <Suspense fallback={<p role="status">Loading dashboard…</p>}>
          <Dashboard onNavigate={closeNavigation} applications={applications} queueError={queueError} bankQueue={bankQueue} />
        </Suspense>
          : page.path === '/admin-profile' ? <AdminProfile fullName={fullName} email={email} onProfileUpdated={onProfileUpdated} />
            : page.path === '/businesses' ? <Businesses />
              : page.path === '/customers' ? <Customers />
                : page.path === '/activity-logs' ? <ActivityLogs />
                  : page.path === '/membership-plans' ? <MembershipPlans />
                  : page.path === '/customer-memberships' ? <CustomerMemberships />
                    : page.path === '/transactions' ? <Transactions />
                      : <section className={isBusinessPage ? 'admin-section business-section' : 'admin-section'}>
              <div className="section-icon"><page.icon size={23} aria-hidden="true" /></div>
              <h1>{page.title}</h1>
              {page.path === '/business-approvals'
                ? <BusinessApprovals applications={applications} queueError={queueError} bankQueue={bankQueue} onReviewed={onReviewed} />
                : page.path === '/customer-queries' ? <SupportQueries key="customer" kind="customer" />
                  : page.path === '/business-queries' ? <SupportQueries key="business" kind="business" />
                    : <p>This section is not connected yet.</p>}
            </section>}
      </main>
    </div>
  </div>
}
