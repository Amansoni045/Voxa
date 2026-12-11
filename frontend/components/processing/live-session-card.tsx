'use client'

import { Check, Clock } from 'lucide-react'
import type { RealStage } from '@/stores/content-store'
import { getContentTypeBadge } from '@/lib/content-helpers'
import type { ContentType } from '@/types/content'

const STANDARD_ACTIVITY: { id: RealStage; label: string }[] = [
  { id: 'connecting', label: 'Check backend connection' },
  { id: 'uploading', label: 'Send recording or media link' },
  { id: 'preparing', label: 'Prepare audio on the server' },
  { id: 'transcribing', label: 'Transcribe speech' },
  { id: 'understanding', label: 'Analyze transcript' },
  { id: 'generating_report', label: 'Assemble report' },
]

const DIRECT_YOUTUBE_ACTIVITY: { id: RealStage; label: string }[] = [
  { id: 'connecting', label: 'Check backend connection' },
  { id: 'uploading', label: 'Send YouTube link' },
  { id: 'understanding', label: 'Analyze YouTube video' },
  { id: 'generating_report', label: 'Assemble report' },
]

export function getProcessingSteps(
  sourceType: ContentType,
  youtubeProvider: 'gemini' | 'download' | null | undefined,
  activeStage: RealStage,
  observedStages: RealStage[]
): { id: RealStage; label: string }[] {
  const skippedAudioStages =
    !observedStages.includes('preparing') &&
    !observedStages.includes('transcribing') &&
    (activeStage === 'understanding' || activeStage === 'generating_report' || activeStage === 'done')

  if (sourceType === 'youtube' && (youtubeProvider === 'gemini' || skippedAudioStages)) {
    return DIRECT_YOUTUBE_ACTIVITY
  }
  return STANDARD_ACTIVITY
}

interface Props {
  activeStage: RealStage
  observedStages: RealStage[]
  youtubeProvider?: 'gemini' | 'download' | null
  sourceName: string
  sourceType?: ContentType
  durationSeconds?: number
  detectedLanguage?: string
  elapsedSeconds: number
  stageElapsedSeconds: number
  lastBackendResponseAt: number | null
}

export function LiveSessionCard({ activeStage, observedStages, youtubeProvider, sourceName, sourceType = 'recording', durationSeconds,
  detectedLanguage, elapsedSeconds, stageElapsedSeconds, lastBackendResponseAt }: Props) {
  const steps = getProcessingSteps(sourceType, youtubeProvider, activeStage, observedStages)
  return (
    <div className="w-full max-w-[520px] flex flex-col gap-5 mt-8 mx-auto text-[13px]">
      <div role="status" className="p-4 rounded-[16px] border border-[var(--color-border)] leading-relaxed" style={{ color: 'var(--color-text-secondary)' }}>
        <p><Clock size={13} className="inline mr-2" />Elapsed: {Math.floor(elapsedSeconds / 60)}m {elapsedSeconds % 60}s · Current step: {stageElapsedSeconds}s</p>
        <p className="mt-1">{lastBackendResponseAt
          ? `Last backend response: ${Math.max(0, Math.floor((Date.now() - lastBackendResponseAt) / 1000))}s ago. A response confirms the connection, not completion.`
          : 'No processing update has been received from the backend yet.'}</p>
        {stageElapsedSeconds >= 45 && <p className="mt-2 text-amber-500">No new processing step has been reported for {stageElapsedSeconds}s. Completion time is unknown. You can keep waiting or cancel.</p>}
      </div>
      <div className="p-5 rounded-[20px] border border-[var(--color-border)] flex flex-col gap-3" style={{ backgroundColor: 'var(--color-surface)' }}>
        <h2 className="uppercase tracking-wider text-[12px]">Current request</h2>
        <p className="break-words">{sourceName}</p>
        <dl className="grid grid-cols-2 gap-3">
          <div><dt className="text-[var(--color-text-tertiary)]">Source</dt><dd>{getContentTypeBadge(sourceType)}</dd></div>
          <div><dt className="text-[var(--color-text-tertiary)]">Duration</dt><dd>{durationSeconds ? `${Math.round(durationSeconds)} seconds` : 'Not reported'}</dd></div>
          <div><dt className="text-[var(--color-text-tertiary)]">Language</dt><dd>{detectedLanguage || 'Not reported'}</dd></div>
        </dl>
      </div>
      <div className="p-5 rounded-[20px] border border-[var(--color-border)] flex flex-col gap-3" style={{ backgroundColor: 'var(--color-surface)' }}>
        <h2 className="uppercase tracking-wider text-[12px]">Processing steps</h2>
        {steps.map(({ id, label }) => {
          const active = id === activeStage
          const completed = !active && observedStages.includes(id)
          return <div key={id} className={`flex items-center gap-3 ${active ? '' : completed ? 'opacity-75' : 'opacity-40'}`}>
            <span className="w-4 h-4 flex items-center justify-center rounded-full border border-current">{completed ? <Check size={11} /> : active ? '•' : ''}</span>
            <span>{label}</span><span className="ml-auto text-[11px]">{active ? 'In progress' : completed ? 'Finished' : 'Not confirmed'}</span>
          </div>
        })}
      </div>
    </div>
  )
}
