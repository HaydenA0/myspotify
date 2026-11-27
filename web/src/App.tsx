import type { ReactNode } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router'
import { isLoggedIn } from './auth'
import AlbumPage from './pages/AlbumPage'
import ArtistPage from './pages/ArtistPage'
import Callback from './pages/Callback'
import Home from './pages/Home'
import Login from './pages/Login'
import { SearchProvider } from './search'
import RefreshButton from './components/RefreshButton'
import GlobalSearch from './components/GlobalSearch'
import Bucket from './components/Bucket'
import Toaster from './components/Toaster'
import PlaylistPage from './pages/PlaylistPage'

function RequireAuth({ children }: { children: ReactNode }) {
  return isLoggedIn() ? children : <Navigate to="/login" replace />
}

export default function App() {
  return (
    <BrowserRouter>
      <SearchProvider>
        <Routes>
          <Route path="/login" element={isLoggedIn() ? <Navigate to="/" replace /> : <Login />} />
          <Route path="/callback" element={<Callback />} />
          <Route path="/" element={<RequireAuth><Home /></RequireAuth>} />
          <Route path="/playlist/:id" element={<RequireAuth><PlaylistPage /></RequireAuth>} />
          <Route path="/album/:id" element={<RequireAuth><AlbumPage /></RequireAuth>} />
          <Route path="/artist/:id" element={<RequireAuth><ArtistPage /></RequireAuth>} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        <RefreshButton />
        <GlobalSearch />
        <Bucket />
        <Toaster />
      </SearchProvider>
    </BrowserRouter>
  )
}
