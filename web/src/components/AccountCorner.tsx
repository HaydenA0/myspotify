import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { isLoggedIn, logout } from '../auth'
import { getMe, type User } from '../spotify'
import AccountMenu from './AccountMenu'

// The profile picture in the top-right corner of every page: hidden until
// the mouse comes near (always shown on touch screens, which can't hover),
// and while its menu is open.
export default function AccountCorner() {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const [user, setUser] = useState<User | null>(null)
  const enabled = isLoggedIn() && !['/login', '/callback'].includes(pathname)

  useEffect(() => {
    if (!enabled || user) return
    getMe() // almost always from cache
      .then(setUser)
      .catch((e) => console.error(e))
  }, [enabled, user])

  if (!enabled || !user) return null

  function signOut() {
    logout()
    setUser(null)
    navigate('/login', { replace: true })
  }

  return (
    <div className="fixed top-0 right-0 z-30 flex size-28 items-start justify-end p-4 sm:p-6">
      <div className="opacity-0 transition-opacity duration-200 [@media(hover:none)]:opacity-100 [:hover>&]:opacity-100 focus-within:opacity-100 has-[[aria-expanded=true]]:opacity-100">
        <AccountMenu user={user} onLogout={signOut} />
      </div>
    </div>
  )
}
