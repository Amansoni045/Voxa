import type { ContentAnalysis, SectionResult } from '@/types/content'
import { detectSourceFromFile, detectSourceFromUrl, extractYoutubeId } from '@/lib/source-detector'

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
  stage: 'connecting' | 'uploading' | 'preparing' | 'loading_model' | 'transcribing' | 'understanding' | 'generating_report' | 'done' | 'error'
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

// ─── Default Mock Content (Isolated for Demo Mode ONLY) ───────────
export const MOCK_CONTENT: ContentAnalysis = {
  id: 'demo-001',
  title: 'Q3 Product Roadmap Review',
  sourceType: 'meeting',
  summary: {
    status: 'SUCCESS',
    content: `• Agreed to accelerate the mobile app launch by two weeks — now targeting September 14th to beat a competitor announcement.
• Marketing and engineering alignment on the new onboarding flow is blocking three downstream workstreams.
• The API migration from v1 to v2 is on track but needs an owner assigned before end of week.
• Budget approval for the design system tooling was discussed but not resolved — requires CFO sign-off.`,
  },
  key_decisions: {
    status: 'SUCCESS',
    content: `1. Move the mobile launch date from September 28th to September 14th.
2. Halt v1 API new features immediately; redirect capacity to v2 migration.
3. Sarah Chen to lead the onboarding redesign starting Monday.
4. Conduct a follow-up review on the design system budget in two weeks.`,
  },
  action_items: {
    status: 'SUCCESS',
    content: `Task: Draft the revised mobile launch plan with timeline breakdown
Owner: Marcus Thompson
Deadline: This Friday

Task: Assign an owner to the v1-to-v2 API migration
Owner: Engineering leads
Deadline: End of week

Task: Schedule CFO meeting for design system budget approval
Owner: Sarah Chen
Deadline: Next Monday

Task: Share onboarding flow mockups with the full team
Owner: Design team
Deadline: Wednesday

Task: Update the product roadmap document to reflect the new dates
Owner: Marcus Thompson
Deadline: Today`,
  },
  questions: {
    status: 'SUCCESS',
    content: `1. Who owns the v1-to-v2 API migration — is it a dedicated team or distributed?
2. Has the competitor launch date been confirmed, or is September 14th based on speculation?
3. What is the CFO's availability for the design system budget discussion?
4. Are there any dependencies between the mobile launch and the onboarding redesign?`,
  },
  transcript: `Marcus Thompson: Alright, let's get started. I want to make sure we cover the mobile launch timing first because that's the most urgent thing on the table.

Sarah Chen: Agreed. I've been looking at the competitor landscape and I think we need to move faster. Their announcement is likely coming in the last week of September, which means if we launch on the 28th we're going to be playing catch-up.

Marcus Thompson: So what are you proposing? Moving it to the 14th?

Sarah Chen: Exactly. It's aggressive but I think it's the right call. Engineering, is that feasible?

Dev Lead: It's tight. We'd have to deprioritize a few features from the launch scope — specifically the social sharing module and the advanced notifications.

Marcus Thompson: Those are table stakes for v2 anyway, not v1. Let's make that trade. Sarah, I want you to lead the revised launch plan. Can you have something by Friday?

Sarah Chen: Yes, I can do that.

Marcus Thompson: Good. Now the other critical item — the API migration. Where are we on v2?

Dev Lead: The foundation is solid. We're about sixty percent done with the migration. The blocker is that v1 still has three teams shipping new features against it, which is slowing everything down.

Marcus Thompson: We need to stop that. No new v1 features starting today. All capacity goes to v2. Who owns this migration?

Dev Lead: That's actually the question — it's currently distributed across three engineers but there's no single owner.

Marcus Thompson: That needs to change by end of week. Whoever runs this needs full authority to make decisions.

Sarah Chen: I can help identify the right person. I know the team well.

Marcus Thompson: Thank you. Last thing — the design system budget. Did anyone get a response from the CFO?

Sarah Chen: Not yet. I'll schedule something for next week. But I want to flag that two of our design tooling contracts expire at the end of the month, so this needs to happen quickly.

Marcus Thompson: Understood. Let's make that happen Monday at the latest. Anything else before we wrap?

Dev Lead: The onboarding redesign — Sarah, when does that actually kick off?

Sarah Chen: Monday. I'll share the initial mockups with the full team on Wednesday so we can get early feedback.

Marcus Thompson: Perfect. Okay, let's wrap this up. Good discussion everyone.`,
  metadata: {
    duration_seconds: 2847,
    detected_language: 'English',
    transcription_engine: 'whisper',
    generation_timestamp: new Date().toISOString(),
    transcript_chunks_count: 3,
    processing_time_seconds: 41,
  },
}

export const MOCK_MEETING = MOCK_CONTENT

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

export async function analyzeContentStream(
  file: File,
  onProgress: (event: PipelineProgressEvent) => void,
  signal?: AbortSignal
): Promise<ContentAnalysis> {
  const info = detectSourceFromFile(file)

  if (IS_DEMO_MODE) {
    onProgress({ stage: 'preparing', message: 'Receiving audio file...' })
    await new Promise((r) => setTimeout(r, 600))
    onProgress({ stage: 'loading_model', message: 'Preparing speech recognition...' })
    await new Promise((r) => setTimeout(r, 800))
    onProgress({ stage: 'transcribing', message: 'Transcribing audio content...' })
    await new Promise((r) => setTimeout(r, 1200))
    onProgress({ stage: 'understanding', message: 'Extracting key decisions and summary...' })
    await new Promise((r) => setTimeout(r, 800))

    const mockRes: ContentAnalysis = {
      ...MOCK_CONTENT,
      id: `file-${Math.random().toString(36).substring(2, 10)}`,
      title: info.title ?? file.name,
      sourceType: info.sourceType,
    }
    onProgress({ stage: 'done', message: 'Analysis complete', result: mockRes })
    return mockRes
  }

  await waitForBackend(onProgress, signal)

  const formData = new FormData()
  formData.append('file', file)

  onProgress({ stage: 'uploading', message: 'Sending the recording to the backend', detail: 'Waiting for the server to confirm receipt. Audio processing has not been confirmed yet.' })
  return requestAnalysis('/analyze/stream', { method: 'POST', body: formData }, onProgress, signal)
}

export async function analyzeContentUrlStream(
  url: string,
  onProgress: (event: PipelineProgressEvent) => void,
  signal?: AbortSignal
): Promise<ContentAnalysis> {
  const info = detectSourceFromUrl(url)
  const ytId = extractYoutubeId(url)

  if (IS_DEMO_MODE) {
    onProgress({ stage: 'preparing', message: 'Downloading media content...' })
    await new Promise((r) => setTimeout(r, 800))
    onProgress({ stage: 'loading_model', message: 'Loading speech model...' })
    await new Promise((r) => setTimeout(r, 800))
    onProgress({ stage: 'transcribing', message: 'Transcribing speech to text...' })
    await new Promise((r) => setTimeout(r, 1200))
    onProgress({ stage: 'understanding', message: 'Analyzing insights and action items...' })
    await new Promise((r) => setTimeout(r, 800))

    const mockRes: ContentAnalysis = {
      ...MOCK_CONTENT,
      id: `url-${ytId ?? Math.random().toString(36).substring(2, 10)}`,
      sourceType: info.sourceType,
      title: info.sourceType === 'youtube' ? 'YouTube Video Analysis' : 'Media Link Analysis',
      metadata: {
        ...MOCK_CONTENT.metadata,
        thumbnailUrl: info.thumbnailUrl,
        originalUrl: url,
      },
    }
    onProgress({ stage: 'done', message: 'Analysis complete', result: mockRes })
    return mockRes
  }

  await waitForBackend(onProgress, signal)

  onProgress({ stage: 'uploading', message: 'Sending the media link to the backend', detail: 'Waiting for the server to confirm the request.' })
  return requestAnalysis('/analyze-url/stream', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }) }, onProgress, signal)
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

export async function analyzeContent(file: File): Promise<ContentAnalysis> {
  return analyzeContentStream(file, () => {})
}

export async function analyzeContentUrl(url: string): Promise<ContentAnalysis> {
  return analyzeContentUrlStream(url, () => {})
}

// Backward compatibility exports
export const analyzeMeeting = analyzeContent
export const analyzeMeetingUrl = analyzeContentUrl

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

export function validateAudioFile(file: File): string | null {
  const ALLOWED_EXTENSIONS = ['.mp3', '.mp4', '.wav', '.m4a', '.ogg', '.webm', '.mkv', '.mov', '.avi']
  const MAX_FILE_SIZE_BYTES = 100 * 1024 * 1024 // 100 MB
  const ext = '.' + file.name.split('.').pop()?.toLowerCase()

  if (!ALLOWED_EXTENSIONS.includes(ext)) {
    return `That format isn't supported. Try MP3, MP4, WAV, M4A, WEBM or MKV.`
  }
  if (file.size > MAX_FILE_SIZE_BYTES) {
    return `That recording is too large. Try a file under 100 MB.`
  }
  return null
}

export function validateYoutubeUrl(url: string): string | null {
  try {
    const u = new URL(url)
    const isYoutube =
      u.hostname === 'youtube.com' ||
      u.hostname === 'www.youtube.com' ||
      u.hostname === 'youtu.be'
    if (!isYoutube) return "Please paste a valid YouTube video link."
    return null
  } catch {
    return "Please enter a valid link."
  }
}
