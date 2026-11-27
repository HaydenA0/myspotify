import { useNavigate } from 'react-router'

// Goes back where we came from (e.g. album -> playlist); home if opened directly.
export default function BackButton() {
  const navigate = useNavigate()

  function goBack() {
    if ((window.history.state?.idx ?? 0) > 0) navigate(-1)
    else navigate('/')
  }

  return (
    <button
      onClick={goBack}
      aria-label="Back"
      className="fixed top-4 left-4 sm:top-6 sm:left-6 z-30 grid size-9 place-items-center rounded-full text-white/60 transition hover:bg-white/10 hover:text-white"
    >
      <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M15 18l-6-6 6-6" />
      </svg>
    </button>
  )
}
