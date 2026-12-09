import { useEffect, useState } from 'react'
import {
  ArrowRight, Bell, ChevronDown, LogOut, Menu, PanelLeftClose, PanelLeftOpen,
  Search, UserRound, X,
} from 'lucide-react'
import { Link, NavLink } from 'react-router-dom'
import { pages } from './adminPages'
import type { AdminPage } from './adminPages'
import './AdminLayout.css'

const shortcuts = [pages[1], pages[2], pages[3], pages[6]]

export function AdminLayout({ page, email, preview, onSignOut }: { page: AdminPage; email: string; preview: boolean; onSignOut: () => void }) {
  const [collapsed, setCollapsed] = useState(false)
  const [drawer, setDrawer] = useState(false)
  const [panel, setPanel] = useState<'search' | 'notifications' | 'profile'>()
  const [query, setQuery] = useState('')
  const [logoutError, setLogoutError] = useState('')
  const [loggingOut, setLoggingOut] = useState(false)
  const results = pages.filter(({ title }) => title.toLowerCase().includes(query.trim().toLowerCase()))

  useEffect(() => {
    document.title = `${page.title} | Subberry Super Admin`
    return () => { document.title = 'Sign in | Subberry Super Admin' }
  }, [page.title])

  function closeNavigation() {
    setPanel(undefined)
    setDrawer(false)
    setQuery('')
  }

  async function logout() {
    const url = import.meta.env.VITE_SIGN_OUT_URL
    setLogoutError('')
    if (!preview && !url) {
      setLogoutError('Logout is unavailable because the session service is not configured.')
      return
    }
    setLoggingOut(true)
    try {
      if (!preview) {
        const response = await fetch(url, { method: 'POST', credentials: 'include' })
        if (!response.ok && response.status !== 401) throw new Error('Logout failed')
      }
      onSignOut()
    } catch {
      setLogoutError('Could not end your session. Please try again.')
    } finally {
      setLoggingOut(false)
    }
  }

  return <div className={`admin-shell${collapsed ? ' sidebar-collapsed' : ''}${drawer ? ' drawer-open' : ''}`}
    onKeyDown={(event) => { if (event.key === 'Escape') { setPanel(undefined); setDrawer(false) } }}>
    {drawer && <button type="button" className="drawer-backdrop" aria-label="Close sidebar" onClick={() => setDrawer(false)} />}
    <aside className="admin-sidebar" id="admin-sidebar">
      <div className="admin-brand">
        <Link to="/dashboard" aria-label="Subberry dashboard" onClick={closeNavigation}>
          <span className="brand-mark" aria-hidden="true"><i /><i /><i /><i /></span>
          <span className="admin-wordmark">subberry<span className="wordmark-dot">.</span></span>
        </Link>
        <button type="button" className="drawer-close" aria-label="Close sidebar" onClick={() => setDrawer(false)}><X size={20} /></button>
      </div>
      <nav aria-label="Admin navigation" className="admin-nav">
        {['Workspace', 'Commerce', 'Support', 'Account'].map((group) => <div className="nav-group" key={group}>
          <p className="nav-label">{group}</p>
          {pages.filter((item) => item.group === group).map(({ path, title, icon: Icon }) => <NavLink
            key={path} to={path} end className="nav-item" aria-label={title} title={title} onClick={closeNavigation}>
            <Icon size={18} aria-hidden="true" /><span>{title}</span>
          </NavLink>)}
          {group === 'Account' && <button className="nav-item" type="button" title="Logout" aria-label="Logout" disabled={loggingOut} onClick={logout}>
            <LogOut size={18} aria-hidden="true" /><span>Logout</span>
          </button>}
        </div>)}
      </nav>
    </aside>
    <div className="admin-main">
      <header className="admin-header">
        <button type="button" className="header-icon desktop-toggle" aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          aria-controls="admin-sidebar" aria-expanded={!collapsed} onClick={() => setCollapsed(!collapsed)}>
          {collapsed ? <PanelLeftOpen size={20} /> : <PanelLeftClose size={20} />}
        </button>
        <button type="button" className="header-icon mobile-toggle" aria-label="Toggle sidebar"
          aria-controls="admin-sidebar" aria-expanded={drawer} onClick={() => setDrawer(!drawer)}><Menu size={21} /></button>
        <span className="header-title">{page.title}</span>
        <div className="header-actions">
          <div className="header-control search-control" onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget) && panel === 'search') setPanel(undefined)
          }}>
            <div className="admin-search">
              <Search size={18} aria-hidden="true" />
              <input aria-label="Search admin pages" type="search" placeholder="Search pages…" value={query}
                onFocus={() => setPanel('search')} onChange={(event) => { setQuery(event.target.value); setPanel('search') }} />
            </div>
            {panel === 'search' && <div className="header-popover search-results">
              {results.length ? results.map(({ path, title, icon: Icon }) => <Link to={path} key={path} onClick={closeNavigation}>
                <Icon size={17} aria-hidden="true" />{title}
              </Link>) : <p>No matching pages.</p>}
            </div>}
          </div>
          <div className="header-control">
            <button type="button" className="header-icon" aria-label="Notifications" aria-expanded={panel === 'notifications'}
              onClick={() => setPanel(panel === 'notifications' ? undefined : 'notifications')}><Bell size={20} /></button>
            {panel === 'notifications' && <section className="header-popover" aria-label="Notifications">
              <strong>Notifications</strong><p>No notifications to display.</p>
            </section>}
          </div>
          <div className="header-control">
            <button type="button" className="profile-trigger" aria-label="Admin account" aria-expanded={panel === 'profile'}
              onClick={() => setPanel(panel === 'profile' ? undefined : 'profile')}>
              <span className="admin-avatar"><UserRound size={17} aria-hidden="true" /></span>
              <span className="profile-name">Super Admin</span><ChevronDown size={15} aria-hidden="true" />
            </button>
            {panel === 'profile' && <div className="header-popover">
              {email && <p className="profile-email">{email}</p>}
              <Link to="/admin-profile" onClick={closeNavigation}><UserRound size={17} aria-hidden="true" />Admin Profile</Link>
              <button type="button" onClick={logout} disabled={loggingOut}><LogOut size={17} aria-hidden="true" />Logout</button>
            </div>}
          </div>
        </div>
      </header>
      <main className="admin-content">
        {logoutError && <p className="admin-error" role="alert">{logoutError}</p>}
        {page.path === '/dashboard' ? <>
          <section className="dashboard-intro">
            <div className="dashboard-icon"><page.icon size={24} aria-hidden="true" /></div>
            <h1>Dashboard</h1>
            <p>Manage businesses, customers, memberships and platform operations from one central workspace.</p>
          </section>
          <section className="quick-links" aria-labelledby="quick-links-title">
            <h2 id="quick-links-title">Quick access</h2>
            <div className="quick-grid">
              {shortcuts.map(({ path, title, icon: Icon }) => <Link key={path} to={path} onClick={closeNavigation}>
                <span className="section-icon"><Icon size={21} aria-hidden="true" /></span>
                <strong>{title}</strong><ArrowRight size={18} aria-hidden="true" />
              </Link>)}
            </div>
          </section>
        </> : <section className="admin-section">
          <div className="section-icon"><page.icon size={23} aria-hidden="true" /></div>
          <h1>{page.title}</h1>
          <p>{page.path === '/admin-profile' ? email || 'Super Admin' : 'No data to display.'}</p>
        </section>}
      </main>
    </div>
  </div>
}
