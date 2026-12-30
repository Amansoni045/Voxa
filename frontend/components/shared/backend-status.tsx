'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { waitForBackend } from '@/lib/api'

export function BackendStatus() {
  const [status, setStatus] = useState('Sending a backend wake-up request…')
  const [detail, setDetail] = useState('Waiting for the backend to confirm it is ready.')
  const [checkedAt, setCheckedAt] = useState<number | null>(null)
  const [checking, setChecking] = useState(false)
  const requestRef = useRef<AbortController | null>(null)

  const check = useCallback(async () => {
    // The periodic check must not overlap a wake-up attempt already in progress.
    if (requestRef.current) return
    const request = new AbortController()
    requestRef.current = request
    setChecking(true)
    try {
      await waitForBackend((progress) => {
        if (request.signal.aborted) return
        setStatus(progress.message)
        setDetail(progress.detail ?? '')
      }, request.signal)
      if (request.signal.aborted) return
      setStatus('Backend responded · ready for an analysis request')
      setDetail('Configuration checked. Model availability is checked when analysis starts.')
    } catch (error) {
      if (request.signal.aborted) return
      setStatus('Backend could not be made ready')
      setDetail(error instanceof Error ? error.message : 'Check the backend deployment and connection.')
    } finally {
      if (requestRef.current === request) {
        requestRef.current = null
        if (!request.signal.aborted) {
          setChecking(false)
          setCheckedAt(Date.now())
        }
      }
    }
  }, [])

  useEffect(() => {
    const initialCheck = setTimeout(check, 0)
    const interval = setInterval(() => void check(), 30000)
    return () => {
      clearTimeout(initialCheck)
      clearInterval(interval)
      requestRef.current?.abort()
      requestRef.current = null
    }
  }, [check])

  return <div className="w-full rounded-[14px] border border-[var(--color-border)] px-4 py-3 text-[12px] leading-relaxed text-[var(--color-text-secondary)]" role="status" aria-live="polite" aria-busy={checking}>
    <p className="font-medium">{status}</p>
    <p className="mt-1">{detail}</p>
    {checkedAt && !checking && <p className="mt-1 opacity-70">Last checked: {new Date(checkedAt).toLocaleTimeString()}</p>}
    <button onClick={() => void check()} disabled={checking} className="mt-2 underline disabled:opacity-50">{checking ? 'Waiting for backend…' : 'Retry connection / wake-up'}</button>
  </div>
}
