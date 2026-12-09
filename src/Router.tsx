import { useState } from 'react'
import { Navigate, Route, Routes, useNavigate } from 'react-router-dom'
import App from './App'
import { AdminLayout } from './AdminLayout'
import { pages } from './adminPages'

export default function Router() {
  const [email, setEmail] = useState('')
  const navigate = useNavigate()
  const preview = import.meta.env.DEV && !import.meta.env.VITE_SIGN_IN_URL

  return <Routes>
    <Route path="/" element={<App onSignIn={(address) => {
      setEmail(address)
      navigate('/dashboard', { replace: true })
    }} />} />
    <Route path="/login" element={<Navigate to="/" replace />} />
    {pages.map((page) => <Route key={page.path} path={page.path} element={email || preview
      ? <AdminLayout page={page} email={email} preview={preview} onSignOut={() => {
        setEmail('')
        navigate('/', { replace: true })
      }} />
      : <Navigate to="/" replace />} />)}
    <Route path="*" element={<Navigate to="/" replace />} />
  </Routes>
}
