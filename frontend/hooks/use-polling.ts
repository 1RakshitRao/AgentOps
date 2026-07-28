'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

interface PollingState<T> {
  data: T | null
  error: Error | null
  loading: boolean
  /** true after the very first successful/failed load */
  ready: boolean
  refresh: () => void
}

/**
 * Lightweight polling hook using native fetch-based loaders.
 * Auto-refreshes on an interval and exposes a manual refresh.
 */
export function usePolling<T>(
  loader: () => Promise<T>,
  intervalMs = 8000,
): PollingState<T> {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<Error | null>(null)
  const [loading, setLoading] = useState(true)
  const [ready, setReady] = useState(false)
  const loaderRef = useRef(loader)
  loaderRef.current = loader

  const run = useCallback(async () => {
    setLoading(true)
    try {
      const result = await loaderRef.current()
      setData(result)
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err : new Error('Unknown error'))
    } finally {
      setLoading(false)
      setReady(true)
    }
  }, [])

  useEffect(() => {
    run()
    if (intervalMs <= 0) return
    const id = setInterval(run, intervalMs)
    return () => clearInterval(id)
  }, [run, intervalMs])

  return { data, error, loading, ready, refresh: run }
}
