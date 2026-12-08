import type { ReactNode } from 'react'
import { createBrowserRouter, Navigate, Outlet, RouterProvider, ScrollRestoration } from 'react-router'
import { isLoggedIn } from './auth'
import AccountCorner from './components/AccountCorner'
import Bucket from './components/Bucket'
import CataloguesKey from './components/CataloguesKey'
import GlobalSearch from './components/GlobalSearch'
import NowPlaying from './components/NowPlaying'
import OfflineBadge from './components/OfflineBadge'
import RefreshButton from './components/RefreshButton'
import RunResume from './components/RunResume'
import Shortcuts from './components/Shortcuts'
import Tabs from './components/Tabs'
import Toaster from './components/Toaster'
import WindowChrome from './components/WindowChrome'
import AlbumPage from './pages/AlbumPage'
import ArtistPage from './pages/ArtistPage'
import Callback from './pages/Callback'
import CataloguePage from './pages/CataloguePage'
import CataloguesPage from './pages/CataloguesPage'
import PlaylistsPage from './pages/PlaylistsPage'
import SavedPage from './pages/SavedPage'
import Home from './pages/Home'
import Login from './pages/Login'
import PlaylistPage from './pages/PlaylistPage'
import { SearchProvider } from './search'

function RequireAuth({ children }: { children: ReactNode }) {
  return isLoggedIn() ? children : <Navigate to="/login" replace />
}

// Checked on each visit (route elements are created once, up front).
function LoginRoute() {
  return isLoggedIn() ? <Navigate to="/" replace /> : <Login />
}

// What every page shares: page search, and the corner/bottom overlays.
function Root() {
  return (
    <SearchProvider>
      {/* New pages open at the top; Back returns to where that page was scrolled. */}
      <ScrollRestoration />
      <Outlet />
      <AccountCorner />
      <RefreshButton />
      <GlobalSearch />
      <Bucket />
      <NowPlaying />
      <RunResume />
      <Toaster />
      <Shortcuts />
      <CataloguesKey />
      <Tabs />
      <WindowChrome />
      <OfflineBadge />
    </SearchProvider>
  )
}

// A data router (rather than <BrowserRouter>) because only it can animate
// page changes with the browser's View Transitions; see `viewTransition` on
// links and the ::view-transition styles in index.css.
const router = createBrowserRouter([
  {
    element: <Root />,
    children: [
      { path: '/login', element: <LoginRoute /> },
      { path: '/callback', element: <Callback /> },
      { path: '/', element: <RequireAuth><Home /></RequireAuth> },
      { path: '/playlist/:id', element: <RequireAuth><PlaylistPage /></RequireAuth> },
      { path: '/album/:id', element: <RequireAuth><AlbumPage /></RequireAuth> },
      { path: '/catalogue/:id', element: <RequireAuth><CataloguePage /></RequireAuth> },
      { path: '/catalogues', element: <RequireAuth><CataloguesPage /></RequireAuth> },
      { path: '/playlists', element: <RequireAuth><PlaylistsPage /></RequireAuth> },
      { path: '/saved', element: <RequireAuth><SavedPage /></RequireAuth> },
      { path: '/artist/:id', element: <RequireAuth><ArtistPage /></RequireAuth> },
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
])

export default function App() {
  return <RouterProvider router={router} />
}
