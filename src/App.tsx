import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { ArrowLeft, ArrowRight, Eye, EyeOff, LockKeyhole, Mail, ShieldCheck } from 'lucide-react'
import { FirebaseError } from 'firebase/app'
import './App.css'
import { browserLocalPersistence, browserSessionPersistence, sendPasswordResetEmail, setPersistence, signInWithEmailAndPassword } from 'firebase/auth'
import { auth } from './services/firebase'
import { firebaseError } from './services/businessApplications'

const rememberKey = 'subberry.admin.email'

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

function App({ accessError }: { accessError: string }) {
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

    setPending(true)
    try {
      if (reset) {
        await sendPasswordResetEmail(auth, address)
        setNotice({ text: 'If an account exists for this email, you will receive a reset link.', error: false })
      } else {
        await setPersistence(auth, remember ? browserLocalPersistence : browserSessionPersistence)
        await signInWithEmailAndPassword(auth, address, password)
        try {
          if (remember) localStorage.setItem(rememberKey, address)
          else localStorage.removeItem(rememberKey)
        } catch {
          // Storage may be disabled by the browser.
        }
        setPassword('')
        setVisible(false)
      }
    } catch (error) {
      const invalidCredentials = !reset && error instanceof FirebaseError &&
        ['auth/invalid-credential', 'auth/wrong-password', 'auth/user-not-found'].includes(error.code)
      setNotice({
        text: invalidCredentials
          ? 'Check your email and password, or choose Forgot password? to reset your password.'
          : firebaseError(error),
        error: true,
      })
    } finally {
      setPending(false)
    }
  }

  return (
    <main className="login-layout">
      <aside className="brand-panel" aria-label="About Subberry Super Admin">
        <div className="wordmark"><BrandMark /><span>subberry<span className="wordmark-dot">.</span></span></div>
        <div className="brand-content">
          <h2>Super Admin</h2>
          <p className="brand-description">Manage businesses, customers, memberships and platform operations from one central workspace.</p>
        </div>
        <div className="brand-footer"><ShieldCheck size={17} aria-hidden="true" /> Authorized personnel only</div>
      </aside>

      <section className="form-panel" aria-labelledby="form-title">
        <div className="form-shell">
          <div className="form-emblem"><LockKeyhole size={25} strokeWidth={1.7} aria-hidden="true" /></div>
          <h1 id="form-title" ref={heading} tabIndex={-1}>{reset ? 'Reset your password' : 'Sign in'}</h1>
          {reset && <p className="form-description">Enter your work email to request a password reset link.</p>}

          <form onSubmit={submit} noValidate>
            <div className="field">
              <label htmlFor="email">Email address</label>
              <div className="input-shell">
                <Mail size={19} aria-hidden="true" />
                <input id="email" ref={emailInput} name="email" type="email" autoComplete="username"
                  placeholder="Enter your email address" value={email} readOnly={pending} required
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
            {!reset && !notice && accessError && <p className="notice field-error" role="alert">{accessError}</p>}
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
