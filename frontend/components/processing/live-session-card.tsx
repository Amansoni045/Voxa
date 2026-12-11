'use client'

import { useEffect, useState } from 'react'
import { motion } from 'framer-motion'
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

export function formatDurationLabel(seconds?: number, isProcessing = false): string {
  if (!seconds || seconds <= 0) return isProcessing ? 'Detecting...' : 'Not reported'
  const total = Math.round(seconds)
  const hrs = Math.floor(total / 3600)
  const mins = Math.floor((total % 3600) / 60)
  const secs = total % 60
  if (hrs > 0) return `${hrs}h ${mins}m ${secs}s`
  if (mins > 0) return `${mins}m ${secs}s`
  return `${secs}s`
}

interface Props {
  activeStage: RealStage
  observedStages: RealStage[]
  youtubeProvider?: 'gemini' | 'download' | null
  sourceName: string
  sourceType?: ContentType
  channelName?: string
  durationSeconds?: number
  detectedLanguage?: string
  elapsedSeconds: number
  stageElapsedSeconds: number
  lastBackendResponseAt: number | null
}

export function LiveSessionCard({ activeStage, observedStages, youtubeProvider, sourceName, sourceType = 'recording', channelName, durationSeconds,
  detectedLanguage, elapsedSeconds, stageElapsedSeconds, lastBackendResponseAt }: Props) {
  const steps = getProcessingSteps(sourceType, youtubeProvider, activeStage, observedStages)
  const confirmedMaxIndex = activeStage === 'done'
    ? steps.length
    : Math.max(
        0,
        ...steps.map((s, idx) => (s.id === activeStage || observedStages.includes(s.id) ? idx : -1))
      )

  const [visualStepIndex, setVisualStepIndex] = useState(0)

  useEffect(() => {
    if (visualStepIndex < confirmedMaxIndex) {
      const timer = setTimeout(() => {
        setVisualStepIndex((prev) => Math.min(prev + 1, confirmedMaxIndex))
      }, 550)
      return () => clearTimeout(timer)
    }
  }, [visualStepIndex, confirmedMaxIndex])

  return (
    <div className="w-full max-w-[520px] flex flex-col gap-5 mt-8 mx-auto text-[13px]">
      <div role="status" className="p-4 rounded-[16px] border border-[var(--color-border)] leading-relaxed" style={{ color: 'var(--color-text-secondary)' }}>
        <p><Clock size={13} className="inline mr-2" />Elapsed: {Math.floor(elapsedSeconds / 60)}m {elapsedSeconds % 60}s · Current step: {stageElapsedSeconds}s</p>
        <p className="mt-1">{lastBackendResponseAt
          ? `Last backend response: ${Math.max(0, Math.floor((Date.now() - lastBackendResponseAt) / 1000))}s ago. A response confirms the connection, not completion.`
          : 'No processing update has been received from the backend yet.'}</p>
        {stageElapsedSeconds >= 60 && (
          <p className="mt-2 text-amber-500">
            {lastBackendResponseAt && Date.now() - lastBackendResponseAt < 25000
              ? `Still processing (${stageElapsedSeconds}s on this step). Longer videos can take 1–3 minutes; connection is active. You can keep waiting or cancel.`
              : `No new processing update has been received for ${stageElapsedSeconds}s. Completion time is unknown. You can keep waiting or cancel.`}
          </p>
        )}
      </div>
      <div className="p-5 rounded-[20px] border border-[var(--color-border)] flex flex-col gap-3" style={{ backgroundColor: 'var(--color-surface)' }}>
        <h2 className="uppercase tracking-wider text-[12px]">Current request</h2>
        <p className="break-words font-medium" style={{ color: 'var(--color-text-primary)' }}>{sourceName}</p>
        <dl className="grid grid-cols-2 gap-3">
          <div><dt className="text-[var(--color-text-tertiary)]">Source</dt><dd>{channelName ? `${getContentTypeBadge(sourceType)} · ${channelName}` : getContentTypeBadge(sourceType)}</dd></div>
          <div><dt className="text-[var(--color-text-tertiary)]">Duration</dt><dd>{formatDurationLabel(durationSeconds, activeStage !== 'done')}</dd></div>
          <div><dt className="text-[var(--color-text-tertiary)]">Language</dt><dd>{detectedLanguage || (activeStage !== 'done' ? 'Detecting...' : 'Not reported')}</dd></div>
        </dl>
      </div>
      <div className="p-5 rounded-[20px] border border-[var(--color-border)] flex flex-col gap-3.5" style={{ backgroundColor: 'var(--color-surface)' }}>
        <h2 className="uppercase tracking-wider text-[12px]">Processing steps</h2>
        {steps.map(({ id, label }, idx) => {
          const completed = idx < visualStepIndex && (observedStages.includes(id) || activeStage === 'done' || idx < confirmedMaxIndex)
          const active = !completed && idx === visualStepIndex && activeStage !== 'done'
          return (
            <div key={id} className="flex flex-col gap-1.5">
              <div className={`flex items-center gap-3 transition-opacity duration-300 ${active ? 'opacity-100' : completed ? 'opacity-80' : 'opacity-40'}`}>
                {completed ? (
                  <motion.span
                    initial={{ scale: 0.7, opacity: 0.5 }}
                    animate={{ scale: 1, opacity: 1 }}
                    transition={{ duration: 0.2 }}
                    className="w-4 h-4 flex items-center justify-center rounded-full bg-[var(--color-accent)] text-white flex-shrink-0"
                  >
                    <Check size={11} strokeWidth={2.5} />
                  </motion.span>
                ) : active ? (
                  <span className="relative w-4 h-4 flex items-center justify-center flex-shrink-0">
                    <motion.span
                      animate={{ scale: [1, 1.5, 1], opacity: [0.35, 0.75, 0.35] }}
                      transition={{ duration: 1.6, repeat: Infinity, ease: 'easeInOut' }}
                      className="absolute inset-0 rounded-full bg-[var(--color-accent)]"
                    />
                    <span className="w-2 h-2 rounded-full bg-[var(--color-accent)] relative z-10" />
                  </span>
                ) : (
                  <span className="w-4 h-4 flex items-center justify-center rounded-full border border-current flex-shrink-0" />
                )}
                <span className={active ? 'font-medium' : ''}>{label}</span>
                <span className="ml-auto text-[11px]">{active ? 'In progress' : completed ? 'Finished' : 'Not confirmed'}</span>
              </div>
              {active && (
                <div className="ml-7 h-1 rounded-full overflow-hidden bg-[var(--color-zone)]">
                  <motion.div
                    className="h-full w-1/3 rounded-full bg-[var(--color-accent)]"
                    animate={{ x: ['-100%', '300%'] }}
                    transition={{ duration: 1.6, repeat: Infinity, ease: 'easeInOut' }}
                  />
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
