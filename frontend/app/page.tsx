'use client'

import { startProcessingRequest } from '@/lib/processing-request'
import { useState, useCallback, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { motion } from 'framer-motion'
import { Clock, Command } from 'lucide-react'
import { BackendStatus } from '@/components/shared/backend-status'
import { Logo } from '@/components/layout/logo'
import { UploadContainer } from '@/components/upload/upload-container'
import { HistoryDrawer } from '@/components/history/history-drawer'
import { CommandPalette } from '@/components/shared/command-palette'
import { useContentStore } from '@/stores/content-store'
import { analyzeContentStream, analyzeContentUrlStream } from '@/lib/api'
import { detectSourceFromFile, detectSourceFromUrl } from '@/lib/source-detector'
import { getHeroHeadline, getHeroSubheading } from '@/lib/content-helpers'
import { staggerContainer, fadeInUp } from '@/lib/motion'

export default function HomePage() {
  const router = useRouter()
  const setCurrentContent = useContentStore((s) => s.setCurrentContent)
  const setProcessingFile = useContentStore((s) => s.setProcessingFile)
  const setProcessingUrl = useContentStore((s) => s.setProcessingUrl)
  const setActiveStage = useContentStore((s) => s.setActiveStage)
  const setYoutubeProvider = useContentStore((s) => s.setYoutubeProvider)
  const updateProcessingMetadata = useContentStore((s) => s.updateProcessingMetadata)
  const setProcessingError = useContentStore((s) => s.setProcessingError)
  const addHistoryItem = useContentStore((s) => s.addHistoryItem)
  const history = useContentStore((s) => s.history)

  const [isHistoryOpen, setIsHistoryOpen] = useState(false)
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false)

  const handleFile = useCallback(
    async (file: File) => {
      const sourceInfo = detectSourceFromFile(file)
      const request = startProcessingRequest()
      setCurrentContent(null)
      setProcessingFile(file.name, sourceInfo.sourceType)
      router.push('/processing')

      try {
        const result = await analyzeContentStream(file, (progress) => {
          if (request.signal.aborted) return
          if (progress.youtubeProvider) setYoutubeProvider(progress.youtubeProvider)
          if (progress.metadata) updateProcessingMetadata(progress.metadata)
          if (progress.heartbeat) { useContentStore.getState().markBackendResponse(); return }
          if (!['connecting', 'uploading'].includes(progress.stage)) useContentStore.getState().markBackendResponse()
          if (progress.stage === 'error') {
            setProcessingError(progress.message, progress.stage)
          } else {
            setActiveStage(progress.stage, progress.message, progress.detail)
          }
        }, request.signal)
        if (request.signal.aborted) return
        setCurrentContent(result)
        addHistoryItem(result)
      } catch (err: any) {
        if (request.signal.aborted) return
        setProcessingError(
          err.message || "We couldn't analyze this file. Please make sure the Voxa backend is running.",
          'preparing'
        )
      }
    },
    [router, setCurrentContent, setProcessingFile, setActiveStage, setYoutubeProvider, updateProcessingMetadata, setProcessingError, addHistoryItem]
  )

  const handleUrl = useCallback(
    async (url: string) => {
      const sourceInfo = detectSourceFromUrl(url)
      const request = startProcessingRequest()
      setCurrentContent(null)
      setProcessingUrl(url, sourceInfo.sourceType)
      router.push('/processing')

      try {
        const result = await analyzeContentUrlStream(url, (progress) => {
          if (request.signal.aborted) return
          if (progress.youtubeProvider) setYoutubeProvider(progress.youtubeProvider)
          if (progress.metadata) updateProcessingMetadata(progress.metadata)
          if (progress.heartbeat) { useContentStore.getState().markBackendResponse(); return }
          if (!['connecting', 'uploading'].includes(progress.stage)) useContentStore.getState().markBackendResponse()
          if (progress.stage === 'error') {
            setProcessingError(progress.message, progress.stage)
          } else {
            setActiveStage(progress.stage, progress.message, progress.detail)
          }
        }, request.signal)
        if (request.signal.aborted) return
        setCurrentContent(result)
        addHistoryItem(result)
      } catch (err: any) {
        if (request.signal.aborted) return
        setProcessingError(
          err.message || "We couldn't analyze this link. Please check the URL or backend connection.",
          'preparing'
        )
      }
    },
    [router, setCurrentContent, setProcessingUrl, setActiveStage, setYoutubeProvider, updateProcessingMetadata, setProcessingError, addHistoryItem]
  )

  // Global Keyboard Shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault()
        setIsCommandPaletteOpen((prev) => !prev)
      } else if ((e.metaKey || e.ctrlKey) && e.key === 'h') {
        e.preventDefault()
        setIsHistoryOpen((prev) => !prev)
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [])

  return (
    <main className="min-h-dvh flex flex-col" style={{ backgroundColor: 'var(--color-bg)' }}>
      {/* Header — Logo + History + Command Palette */}
      <header className="flex items-center justify-between px-6 md:px-10 h-16 flex-shrink-0 border-b border-[var(--color-separator)]">
        <Logo size="md" />

        <div className="flex items-center gap-3">
          {/* Cmd+K trigger button */}
          <button
            onClick={() => setIsCommandPaletteOpen(true)}
            aria-label="Open command palette (Cmd+K)"
            className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-[8px] border border-[var(--color-border)] text-[12px] transition-all hover:bg-[var(--color-surface-hover)]"
            style={{ color: 'var(--color-text-tertiary)' }}
          >
            <Command size={13} />
            <span>Search & Commands</span>
            <kbd className="font-mono text-[10px] px-1 py-0.5 rounded bg-[var(--color-zone)] border border-[var(--color-border)]">
              ⌘K
            </kbd>
          </button>

          {/* History trigger button */}
          <button
            onClick={() => setIsHistoryOpen(true)}
            aria-label="Open history workspace"
            className="flex items-center gap-2 px-3.5 py-1.5 rounded-[8px] border border-[var(--color-border)] text-[13px] font-medium transition-all hover:bg-[var(--color-surface-hover)]"
            style={{ color: 'var(--color-text-primary)' }}
          >
            <Clock size={15} className="text-[var(--color-accent)]" />
            <span>History</span>
            {history.length > 0 && (
              <span className="px-1.5 py-0.2 rounded-full text-[11px] bg-[var(--color-accent-light)] text-[var(--color-accent)] font-semibold">
                {history.length}
              </span>
            )}
          </button>
        </div>
      </header>

      {/* Main content — centered vertically */}
      <div className="flex-1 flex flex-col items-center justify-center px-5 pb-16 pt-8">
        <motion.div
          initial="hidden"
          animate="visible"
          variants={staggerContainer}
          className="w-full max-w-[540px] flex flex-col items-center gap-10"
        >
          {/* Hero Header */}
          <motion.div variants={fadeInUp} className="text-center flex flex-col items-center gap-3">
            <h1
              className="text-[48px] md:text-[56px] font-bold leading-[1.08] tracking-[-0.035em]"
              style={{ color: 'var(--color-text-primary)' }}
            >
              {getHeroHeadline()}
            </h1>
            <p
              className="text-[16px] md:text-[17px] leading-[1.6] tracking-[-0.01em] max-w-[460px]"
              style={{ color: 'var(--color-text-secondary)' }}
            >
              {getHeroSubheading()}
            </p>
          </motion.div>

          <BackendStatus />

          {/* Integrated Upload Container */}
          <motion.div variants={fadeInUp} className="w-full">
            <UploadContainer onFile={handleFile} onUrl={handleUrl} />
          </motion.div>
        </motion.div>
      </div>

      {/* History Drawer Modal */}
      <HistoryDrawer isOpen={isHistoryOpen} onClose={() => setIsHistoryOpen(false)} />

      {/* Command Palette Modal */}
      <CommandPalette
        isOpen={isCommandPaletteOpen}
        onClose={() => setIsCommandPaletteOpen(false)}
        onOpenHistory={() => setIsHistoryOpen(true)}
        onOpenAnalyzeAnother={() => {}}
      />
    </main>
  )
}
