import { useEffect, useRef } from 'react'
import { useLocation } from 'react-router-dom'

/** First load for a long-lived provider that only some pages use (CRM, Marketing). Instead of every
 * user firing those requests the instant they sign in — competing with the data the page they
 * actually landed on needs — it fetches immediately if you're on one of its pages, otherwise waits a
 * few seconds (so the landing page gets the bandwidth and the database first) and then warms it in
 * the background. Visiting one of its pages before then starts the fetch right away. */
export function useLazyFirstFetch(refetch: () => Promise<void>, routePrefixes: string[], idleDelayMs = 8000) {
  const { pathname } = useLocation()
  const started = useRef(false)
  const onRoute = routePrefixes.some((p) => pathname.startsWith(p))

  useEffect(() => {
    if (started.current) return
    if (onRoute) {
      started.current = true
      void refetch()
      return
    }
    const timer = setTimeout(() => {
      if (started.current) return
      started.current = true
      void refetch()
    }, idleDelayMs)
    return () => clearTimeout(timer)
  }, [onRoute, refetch, idleDelayMs])
}
