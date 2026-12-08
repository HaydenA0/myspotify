import { useState } from "react";
import { useLocation } from "react-router";
import { invalidate, isLoggedIn } from "../auth";
import { restartPlayer } from "../lib/player";

// What each page shows, as the API paths to drop so the page re-reads it
// fresh from Spotify.
function stalePathsFor(pathname: string): ((path: string) => boolean) | null {
  const [, page, id] = pathname.split("/");
  if (page === "playlist" && id) return (p) => p.startsWith(`/playlists/${id}`);
  if (page === "album" && id) return (p) => p.startsWith(`/albums/${id}`);
  if (page === "artist" && id) return (p) => p.startsWith(`/artists/${id}`);
  if (pathname === "/") return (p) => p.startsWith("/me/playlists");
  return null;
}

const BUTTON =
  "flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-xs font-medium text-white/80 ring-1 ring-white/15 backdrop-blur-xl transition-opacity duration-200 hover:bg-white/20 hover:text-white focus-visible:opacity-100 [@media(hover:none)]:opacity-100 [:hover>&]:opacity-100";

// Small "Restart player" and "Refresh" buttons tucked in the bottom-right
// corner; they only show while hovered (always on touch screens, which can't
// hover). Refresh only on pages it can re-read.
export default function RefreshButton() {
  const { pathname } = useLocation();
  const [spinning, setSpinning] = useState(false);
  const [restarting, setRestarting] = useState(false);
  if (!isLoggedIn() || ["/login", "/callback"].includes(pathname)) return null;
  const stale = stalePathsFor(pathname);

  async function restart() {
    if (restarting) return;
    setRestarting(true);
    await restartPlayer();
    setRestarting(false);
  }

  async function refresh() {
    if (spinning) return;
    setSpinning(true);
    if (!stale) return;
    await invalidate(stale); // drops cached copies and tells the page to reload
    setTimeout(() => setSpinning(false), 800);
  }

  return (
    <div className="fixed right-0 bottom-0 z-30 flex h-28 items-end justify-end gap-2 p-4 sm:p-6">
      <button
        onClick={restart}
        onMouseDown={(e) => e.preventDefault()} // keep Space as play/pause
        title="Restart this computer's player, when it's stuck (carries on where it was)"
        className={`${BUTTON} ${restarting ? "opacity-100" : "opacity-0"}`}
      >
        <svg
          viewBox="0 0 24 24"
          className={`size-3.5 ${restarting ? "animate-pulse" : ""}`}
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M12 3v8" />
          <path d="M6.3 6.8a8 8 0 1 0 11.4 0" />
        </svg>
        {restarting ? "Restarting…" : "Restart player"}
      </button>
      {stale && (
        <button
          onClick={refresh}
          className={`${BUTTON} ${spinning ? "opacity-100" : "opacity-0"}`}
        >
          <svg
            viewBox="0 0 24 24"
            className={`size-3.5 ${spinning ? "animate-spin" : ""}`}
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M21 12a9 9 0 1 1-2.64-6.36" />
            <path d="M21 4v5h-5" />
          </svg>
          Refresh
        </button>
      )}
    </div>
  );
}
