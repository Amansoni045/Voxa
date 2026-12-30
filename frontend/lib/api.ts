import type { ContentAnalysis, SectionResult } from '@/types/content'
import { demoAnalysis, MOCK_CONTENT } from '@/lib/demo'

export function getBackendApiUrl(
  configured = process.env.NEXT_PUBLIC_API_URL,
  hostname = typeof window === 'undefined' ? 'localhost' : window.location.hostname
): string {
  const isLocal = (host: string) => /^(localhost|127\.[0-9.]+|\[::1\]|0\.0\.0\.0)$/.test(host)
  if (!configured?.trim() && !isLocal(hostname)) {
    throw new Error('The hosted website has no backend URL configured. Set NEXT_PUBLIC_API_URL to the public HTTPS backend URL and redeploy the frontend.')
  }
  let url: URL
  try { url = new URL(configured?.trim() || 'http://localhost:8000') }
  catch { throw new Error('The backend URL is invalid. Set NEXT_PUBLIC_API_URL to a complete HTTPS URL and redeploy.') }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('The backend URL must be an HTTP(S) base URL without credentials, query parameters, or fragments.')
  }
  if (!isLocal(hostname) && (isLocal(url.hostname) || url.protocol !== 'https:')) {
    throw new Error('The hosted website needs a public HTTPS backend URL. A localhost or HTTP-only backend cannot serve hosted visitors. Update NEXT_PUBLIC_API_URL and redeploy.')
  }
  return url.toString().replace(/\/+$/, '')
}

const IS_DEMO_MODE = process.env.NEXT_PUBLIC_DEMO_MODE === 'true'

export interface PipelineProgressEvent {
  stage: 'connecting' | 'uploading' | 'preparing' | 'transcribing' | 'understanding' | 'generating_report' | 'done' | 'error'
  message: string
  detail?: string
  result?: ContentAnalysis
  error?: string
  heartbeat?: boolean
  youtubeProvider?: 'gemini' | 'download'
  metadata?: {
    title?: string
    duration_seconds?: number
    detected_language?: string
    channelName?: string
    thumbnailUrl?: string
  }
}

// ─── Real-Time Stream SSE Helper ─────────────────────────────────

export async function consumeSseStream(
  response: Response,
  onProgress: (event: PipelineProgressEvent) => void,
  options: { idleTimeoutMs?: number; totalTimeoutMs?: number } = {}
): Promise<ContentAnalysis> {
  if (!response.body) {
    throw new Error('Response body stream is empty.')
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8')
  let buffer = ''
  let finalResult: ContentAnalysis | null = null

  let currentEventName = 'message'
  let dataLines: string[] = []
  const startedAt = Date.now()
  let latest: PipelineProgressEvent = { stage: 'preparing', message: 'Waiting for the server to report progress' }

  const dispatch = () => {
    if (!dataLines.length) return
    const parsed = JSON.parse(dataLines.join('\n'))
    dataLines = []
    if (currentEventName === 'progress') {
      latest = {
        stage: parsed.stage,
        message: parsed.message,
        detail: parsed.detail,
        ...(parsed.metadata ? { metadata: parsed.metadata } : {}),
      }
      onProgress(latest)
    } else if (currentEventName === 'result') {
      finalResult = parsed as ContentAnalysis
      const failed = ['summary', 'key_decisions', 'action_items', 'questions'].some(key => parsed[key]?.status === 'FAILED')
      onProgress({ stage: 'done', message: failed ? 'Report available with section errors' : 'Report received', result: finalResult })
    } else if (currentEventName === 'error') {
      const message = parsed.detail || parsed.message || 'Backend processing failed'
      onProgress({ stage: 'error', message: parsed.message || 'Processing failed', error: message })
      throw new Error(message)
    }
    currentEventName = 'message'
  }

  try {
    while (true) {
      const remaining = (options.totalTimeoutMs ?? 600000) - (Date.now() - startedAt)
      if (remaining <= 0) throw new Error('Analysis did not finish within 10 minutes. Its completion could not be confirmed. Please try a shorter recording.')
      let timer: ReturnType<typeof setTimeout> | undefined
      const { value, done } = await Promise.race([
        reader.read(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error(remaining <= (options.idleTimeoutMs ?? 45000)
            ? 'Analysis exceeded the time limit. Its completion could not be confirmed.'
            : 'The server stopped sending updates. The connection may have been interrupted; analysis completion could not be confirmed.')),
            Math.min(options.idleTimeoutMs ?? 45000, remaining))
        }),
      ]).finally(() => clearTimeout(timer))
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const rawLine of lines) {
        const line = rawLine.replace(/\r$/, '')
        if (line.startsWith(':')) onProgress({ ...latest, heartbeat: true })
        else if (!line) {
          dispatch()
          if (finalResult) break
        }
        else if (line.startsWith('event:')) currentEventName = line.slice(6).trim()
        else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart())
      }
      if (finalResult) break
      if (done) {
        if (buffer.startsWith('data:')) dataLines.push(buffer.slice(5).trimStart())
        dispatch()
        break
      }
    }
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }

  if (!finalResult) {
    throw new Error("Backend stream finished without emitting a final analysis result.")
  }

  return finalResult
}

// Wake sleeping hosts before sending an upload. Never automatically repeat a POST.
export async function waitForBackend(onProgress: (event: PipelineProgressEvent) => void, signal?: AbortSignal) {
  const apiBase = getBackendApiUrl()
  const started = Date.now()
  const deadline = started + 90000
  while (Date.now() < deadline) {
    signal?.throwIfAborted()
    const elapsed = Math.floor((Date.now() - started) / 1000)
    onProgress({ stage: 'connecting', message: elapsed === 0 ? 'Sending a backend wake-up request' : 'Waiting for backend startup or response',
      detail: `Checking readiness (${elapsed}s). If the backend is sleeping, this request can trigger startup on supported hosts. Startup is not yet confirmed; analysis has not started.` })
    let response: Response
    try {
      response = await fetch(`${apiBase}/ready`, {
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(6000)]) : AbortSignal.timeout(6000), cache: 'no-store',
      })
    } catch {
      signal?.throwIfAborted()
      await new Promise((resolve) => setTimeout(resolve, 1500))
      continue
    }
    const data = await response.json().catch(() => null)
    if (response.ok && data?.status === 'ready') {
      const youtubeProvider = data.youtube_provider === 'gemini' || data.youtube_provider === 'download'
        ? data.youtube_provider
        : undefined
      if (youtubeProvider) {
        onProgress({
          stage: 'connecting',
          message: 'Backend is ready',
          detail: 'Connection confirmed.',
          youtubeProvider,
        })
      }
      return
    }
    if (data?.status === 'not_ready') {
      throw new Error(`The backend is running but is not ready: ${(data.errors ?? []).join('; ')}. The site owner needs to fix the backend configuration.`)
    }
    if (response.status === 404 || (response.ok && data && data.status !== 'ready')) {
      throw new Error('The backend readiness endpoint is missing or invalid. Check the API URL and deploy the updated backend.')
    }
    await new Promise((resolve) => setTimeout(resolve, 1500))
  }
  throw new Error('The backend did not respond within 90 seconds. It may be offline, starting slowly, or blocked by a connection issue. Analysis has not started.')
}

async function requestAnalysis(path: string, init: RequestInit, onProgress: (event: PipelineProgressEvent) => void, signal?: AbortSignal) {
  const controller = new AbortController()
  const headerTimer = setTimeout(() => controller.abort(), 90000)
  const timeout = AbortSignal.any([controller.signal, AbortSignal.timeout(600000)])
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout
  let response: Response
  try {
    response = await fetch(`${getBackendApiUrl()}${path}`, { ...init, signal: requestSignal })
    clearTimeout(headerTimer)
  } catch {
    clearTimeout(headerTimer)
    signal?.throwIfAborted()
    throw new Error('The backend did not accept the request or the connection was interrupted. Analysis completion could not be confirmed. Please retry.')
  }
  if (!response.ok) {
    const data = await response.json().catch(() => null)
    throw new Error(typeof data?.detail === 'string' ? data.detail : `The backend returned HTTP ${response.status}. Please retry shortly.`)
  }
  // A separate total timeout bounds processing after the response headers arrive.
  return consumeSseStream(response, onProgress)
}

// ─── API Functions ────────────────────────────────────────────────

export async function analyzeContent(
  source: File | string,
  onProgress: (event: PipelineProgressEvent) => void,
  signal?: AbortSignal
): Promise<ContentAnalysis> {
  if (IS_DEMO_MODE) return demoAnalysis(source, onProgress, signal)

  await waitForBackend(onProgress, signal)
  if (typeof source === 'string') {
    onProgress({ stage: 'uploading', message: 'Sending the media link to the backend', detail: 'Waiting for the server to confirm the request.' })
    return requestAnalysis('/analyze-url/stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: source }),
    }, onProgress, signal)
  }

  const formData = new FormData()
  formData.append('file', source)
  onProgress({ stage: 'uploading', message: 'Sending the recording to the backend', detail: 'Waiting for the server to confirm receipt.' })
  return requestAnalysis('/analyze/stream', { method: 'POST', body: formData }, onProgress, signal)
}

export async function retryTranscriptSections(transcript: string): Promise<{
  summary: SectionResult
  key_decisions: SectionResult
  action_items: SectionResult
  questions: SectionResult
}> {
  if (IS_DEMO_MODE) {
    return {
      summary: MOCK_CONTENT.summary as SectionResult,
      key_decisions: MOCK_CONTENT.key_decisions as SectionResult,
      action_items: MOCK_CONTENT.action_items as SectionResult,
      questions: MOCK_CONTENT.questions as SectionResult,
    }
  }

  const response = await fetch(`${getBackendApiUrl()}/analyze-transcript`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ transcript }),
  })

  if (!response.ok) {
    const data = await response.json().catch(() => null)
    throw new Error(typeof data?.detail === 'string' ? data.detail : `Failed to retry transcript sections (HTTP ${response.status}).`)
  }

  return response.json()
}

export async function chatWithMeeting(
  contentId: string,
  question: string,
  transcript?: string
): Promise<string> {
  if (IS_DEMO_MODE) {
    return 'Based on the content transcript, the team agreed to accelerate delivery timelines and assign ownership to the core workstreams.'
  }

  const response = await fetch(`${getBackendApiUrl()}/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ meeting_id: contentId, question, transcript }),
  })

  if (!response.ok) {
    const data = await response.json().catch(() => null)
    throw new Error(typeof data?.detail === 'string' ? data.detail : `The answer service returned HTTP ${response.status}. Please retry shortly.`)
  }

  const data = await response.json()
  return data.answer ?? data.response ?? ''
}
