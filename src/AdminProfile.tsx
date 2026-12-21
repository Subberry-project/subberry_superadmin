import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { KeyRound, Pencil, UserRound } from 'lucide-react'
import { FirebaseError } from 'firebase/app'
import { EmailAuthProvider, reauthenticateWithCredential, reload, sendPasswordResetEmail, updateProfile, verifyBeforeUpdateEmail } from 'firebase/auth'
import { auth } from './services/firebase'
import { firebaseError } from './services/businessApplications'

export function AdminProfile({ fullName, email, onProfileUpdated }: {
  fullName: string; email: string; onProfileUpdated: (fullName: string, email: string) => void
}) {
  const [editing, setEditing] = useState(false)
  const [nameDraft, setNameDraft] = useState('')
  const [emailDraft, setEmailDraft] = useState('')
  const [password, setPassword] = useState('')
  const [saving, setSaving] = useState(false)
  const [pendingEmail, setPendingEmail] = useState('')
  const [profileNotice, setProfileNotice] = useState<{ text: string; error?: boolean }>()
  const [sending, setSending] = useState(false)
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>()
  const emailChanged = emailDraft.trim().toLowerCase() !== email.toLowerCase()

  useEffect(() => {
    if (!pendingEmail) return
    const user = auth.currentUser
    if (!user) return
    let active = true

    async function refreshProfile() {
      if (!user) return
      try {
        await reload(user)
        if (!active || auth.currentUser !== user || user.email?.toLowerCase() !== pendingEmail.toLowerCase()) return
        onProfileUpdated(user.displayName?.trim() ?? '', user.email)
        setPendingEmail('')
        setProfileNotice({ text: 'Email address verified and updated.' })
      } catch {
        // A subsequent focus or sign-in will refresh the account after verification.
      }
    }

    window.addEventListener('focus', refreshProfile)
    return () => {
      active = false
      window.removeEventListener('focus', refreshProfile)
    }
  }, [onProfileUpdated, pendingEmail])

  function startEditing() {
    setNameDraft(fullName)
    setEmailDraft(email)
    setProfileNotice(undefined)
    setEditing(true)
  }

  function cancelEditing() {
    setPassword('')
    setProfileNotice(undefined)
    setEditing(false)
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!editing || saving) return
    const user = auth.currentUser
    if (!user) {
      setProfileNotice({ text: 'Sign in again to edit your profile.', error: true })
      return
    }
    const name = nameDraft.trim()
    const address = emailDraft.trim()
    if (emailChanged && (!user.email || !password)) {
      setProfileNotice({ text: 'Enter your current password to change your email address.', error: true })
      return
    }

    setSaving(true)
    setProfileNotice(undefined)
    let nameSaved = false
    try {
      if (emailChanged && user.email) {
        await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, password))
      }
      if (name !== (user.displayName?.trim() ?? '')) {
        await updateProfile(user, { displayName: name })
        nameSaved = true
        if (auth.currentUser === user) onProfileUpdated(name, user.email ?? '')
      }
      if (emailChanged) {
        await verifyBeforeUpdateEmail(user, address)
        setPendingEmail(address)
        setProfileNotice({ text: `Verification link sent to ${address}. Your current email stays active until you verify the new one.` })
      } else {
        setProfileNotice({ text: 'Profile saved.' })
      }
      setEditing(false)
    } catch (error) {
      const invalidPassword = error instanceof FirebaseError &&
        ['auth/invalid-credential', 'auth/wrong-password'].includes(error.code)
      const message = invalidPassword ? 'Check your current password and try again.' : firebaseError(error)
      setProfileNotice({ text: nameSaved ? `Your name was saved. The email change could not be requested. ${message}` : message, error: true })
    } finally {
      setPassword('')
      setSaving(false)
    }
  }

  async function changePassword() {
    if (!email || sending) return
    setSending(true)
    setNotice(undefined)
    try {
      await sendPasswordResetEmail(auth, email)
      setNotice({ text: 'A password reset link was sent to your email address.' })
    } catch (error) {
      setNotice({ text: firebaseError(error), error: true })
    } finally {
      setSending(false)
    }
  }

  return <section className="admin-profile" aria-labelledby="admin-profile-heading">
    <div className="admin-profile-heading">
      <h1 id="admin-profile-heading">
        <UserRound size={27} strokeWidth={1.7} aria-hidden="true" />
        Personal details
      </h1>
      {!editing && <button type="button" onClick={startEditing}>
        <Pencil size={15} aria-hidden="true" /> Edit Profile
      </button>}
    </div>
    <form onSubmit={saveProfile}>
      <dl className="admin-profile-fields">
        <div>
          <dt>{editing ? <label htmlFor="admin-full-name">Full Name</label> : 'Full Name'}</dt>
          <dd>{editing ? <input id="admin-full-name" autoComplete="name" value={nameDraft}
            onChange={(event) => setNameDraft(event.target.value)} readOnly={saving} /> : fullName || 'Not set'}</dd>
        </div>
        <div>
          <dt>{editing ? <label htmlFor="admin-email">Email Address</label> : 'Email Address'}</dt>
          <dd>{editing ? <input id="admin-email" type="email" autoComplete="email" value={emailDraft}
            onChange={(event) => setEmailDraft(event.target.value)} required readOnly={saving} /> : email || 'Not set'}</dd>
        </div>
        <div><dt>Role</dt><dd>Super Admin</dd></div>
        {editing && emailChanged && <div>
          <dt><label htmlFor="admin-current-password">Current password</label></dt>
          <dd><input id="admin-current-password" type="password" autoComplete="current-password" value={password}
            onChange={(event) => setPassword(event.target.value)} required readOnly={saving} /></dd>
        </div>}
      </dl>
      {editing && <div className="admin-profile-edit-actions">
        <button type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save Changes'}</button>
        <button type="button" disabled={saving} onClick={cancelEditing}>Cancel</button>
      </div>}
      {profileNotice && <div className="admin-profile-notice" role={profileNotice.error ? 'alert' : 'status'}>{profileNotice.text}</div>}
    </form>
    <div className="admin-profile-password">
      <div className="admin-profile-heading">
        <div>
          <h2>Password</h2>
          <p>We’ll send a reset link to your current email address.</p>
        </div>
        <button type="button" onClick={() => void changePassword()} disabled={!email || sending}>
          <KeyRound size={16} aria-hidden="true" />
          {sending ? 'Sending reset link…' : 'Change Password'}
        </button>
      </div>
      {notice && <div className="admin-profile-notice" role={notice.error ? 'alert' : 'status'}>{notice.text}</div>}
    </div>
  </section>
}
