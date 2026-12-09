import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { ArrowLeft, ArrowRight, Eye, EyeOff, LockKeyhole, Mail, ShieldCheck } from 'lucide-react'
import './App.css'

const rememberKey = 'subberry.admin.email'
const signInUrl = import.meta.env.VITE_SIGN_IN_URL
const resetUrl = import.meta.env.VITE_PASSWORD_RESET_URL

function rememberedEmail() {
  try {
    return localStorage.getItem(rememberKey) ?? ''
  } catch {
    return ''
  }
}

function BrandMark() {
  return <span className="brand-mark" aria-hidden="true"><i /><i /><i /><i /></span>
}

function App({ onSignIn }: { onSignIn: (email: string) => void }) {
  const [email, setEmail] = useState(rememberedEmail)
  const [password, setPassword] = useState('')
  const [remember, setRemember] = useState(() => Boolean(rememberedEmail()))
  const [visible, setVisible] = useState(false)
  const [reset, setReset] = useState(false)
  const [pending, setPending] = useState(false)
  const [errors, setErrors] = useState<{ email?: string; password?: string }>({})
  const [notice, setNotice] = useState<{ text: string; error: boolean }>()
  const emailInput = useRef<HTMLInputElement>(null)
  const passwordInput = useRef<HTMLInputElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const changedView = useRef(false)

  useEffect(() => {
    if (changedView.current) heading.current?.focus()
  }, [reset])

  function switchView(next: boolean) {
    changedView.current = true
    setReset(next)
    setErrors({})
    setNotice(undefined)
    setPassword('')
    setVisible(false)
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    const address = email.trim()
    const emailError = !address ? 'Enter your email address.' :
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address) ? 'Enter a valid email address.' : undefined
    const passwordError = !reset && !password ? 'Enter your password.' : undefined
    setErrors({ email: emailError, password: passwordError })
    setNotice(undefined)

    if (emailError || passwordError) {
      if (emailError) emailInput.current?.focus()
      else passwordInput.current?.focus()
      return
    }

    const url = reset ? resetUrl : signInUrl
    if (!url && !reset && import.meta.env.DEV) {
      setPassword('')
      setVisible(false)
      onSignIn(address)
      return
    }
    if (!url) {
      setNotice({ text: reset ? 'Password reset is unavailable. Contact your Subberry administrator.' : 'Sign-in is currently unavailable.', error: true })
      return
    }

    setPending(true)
    try {
      const response = await fetch(url, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(reset ? { email: address } : { email: address, password, remember }),
      })
      if (!response.ok) {
        setNotice({
          error: true,
          text: !reset && response.status === 401
            ? 'Check your email and password and try again.'
            : 'We couldn’t complete your request. Please try again.',
        })
        return
      }
      if (reset) {
        setNotice({ text: 'If an account exists for this email, you’ll receive a reset link.', error: false })
      } else {
        try {
          if (remember) localStorage.setItem(rememberKey, address)
          else localStorage.removeItem(rememberKey)
        } catch {
          // Storage may be disabled by the browser.
        }
        setPassword('')
        setVisible(false)
        const destination = import.meta.env.VITE_SIGN_IN_DESTINATION
        if (destination) window.location.assign(destination)
        else onSignIn(address)
      }
    } catch {
      setNotice({ text: 'We couldn’t connect. Please try again.', error: true })
    } finally {
      setPending(false)
    }
  }

  return (
    <main className="login-layout">
      <aside className="brand-panel" aria-label="About Subberry Super Admin">
        <div className="contours" aria-hidden="true">
          {Array.from({ length: 22 }, (_, index) => (
            <span key={index} style={{
              width: 210 + index * 25,
              height: 162 + index * 24,
              marginLeft: -index * 7,
              marginTop: index * 6,
              rotate: `${index * 2 - 24}deg`,
            }} />
          ))}
        </div>
        <div className="wordmark"><BrandMark /><span>subberry<span className="wordmark-dot">.</span></span></div>
        <div className="brand-content">
          <h2>One platform.<br /><em>Complete control.</em></h2>
          <p className="brand-description">Manage businesses, customers, memberships and platform operations from one central workspace.</p>
        </div>
        <div className="brand-footer"><ShieldCheck size={17} aria-hidden="true" /> Authorized personnel only</div>
      </aside>

      <section className="form-panel" aria-labelledby="form-title">
        <div className="form-shell">
          <div className="form-emblem"><LockKeyhole size={25} strokeWidth={1.7} aria-hidden="true" /></div>
          <h1 id="form-title" ref={heading} tabIndex={-1}>{reset ? 'Reset your password' : 'Welcome back'}</h1>
          {reset && <p className="form-description">Enter your work email to request a password reset link.</p>}

          <form onSubmit={submit} noValidate>
            <div className="field">
              <label htmlFor="email">Email address</label>
              <div className="input-shell">
                <Mail size={19} aria-hidden="true" />
                <input id="email" ref={emailInput} name="email" type="email" autoComplete="username"
                  placeholder="you@subberry.com" value={email} readOnly={pending} required
                  aria-invalid={Boolean(errors.email)} aria-describedby={errors.email ? 'email-error' : undefined}
                  onChange={(event) => { setEmail(event.target.value); setErrors({ ...errors, email: undefined }); setNotice(undefined) }} />
              </div>
              {errors.email && <p className="field-error" id="email-error">{errors.email}</p>}
            </div>

            {!reset && <>
              <div className="field">
                <label htmlFor="password">Password</label>
                <div className="input-shell">
                  <LockKeyhole size={18} aria-hidden="true" />
                  <input id="password" ref={passwordInput} name="password" type={visible ? 'text' : 'password'}
                    autoComplete="current-password" placeholder="Enter your password" value={password} readOnly={pending} required
                    aria-invalid={Boolean(errors.password)} aria-describedby={errors.password ? 'password-error' : undefined}
                    onChange={(event) => { setPassword(event.target.value); setErrors({ ...errors, password: undefined }); setNotice(undefined) }} />
                  <button className="visibility" type="button" onClick={() => setVisible(!visible)}
                    aria-label={visible ? 'Hide password' : 'Show password'}>
                    {visible ? <EyeOff size={19} aria-hidden="true" /> : <Eye size={19} aria-hidden="true" />}
                  </button>
                </div>
                {errors.password && <p className="field-error" id="password-error">{errors.password}</p>}
              </div>
              <div className="form-options">
                <label className="remember"><input type="checkbox" name="remember" disabled={pending} checked={remember} onChange={(event) => setRemember(event.target.checked)} /> Remember me</label>
                <button className="text-button" type="button" disabled={pending} onClick={() => switchView(true)}>Forgot password?</button>
              </div>
            </>}

            <button className="submit" type="submit" disabled={pending}>
              {pending ? (reset ? 'Sending…' : 'Signing in…') : (reset ? 'Send reset link' : 'Sign in')}
              <ArrowRight size={18} aria-hidden="true" />
            </button>
            {notice && <p className={notice.error ? 'notice field-error' : 'notice'} role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}
            {reset && <button className="text-button back" type="button" disabled={pending} onClick={() => switchView(false)}><ArrowLeft size={16} aria-hidden="true" /> Back to sign in</button>}
          </form>
        </div>
        <footer className="form-footer">© {new Date().getFullYear()} Subberry</footer>
      </section>
    </main>
  )
}

export default App
