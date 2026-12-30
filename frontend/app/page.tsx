'use client'

import { startProcessingRequest } from '@/lib/processing-request'
import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { motion } from 'framer-motion'
import { Command } from 'lucide-react'
import { BackendStatus } from '@/components/shared/backend-status'
import { Logo } from '@/components/layout/logo'
import { UploadContainer } from '@/components/upload/upload-container'
import { CommandPalette } from '@/components/shared/command-palette'
import { useContentStore } from '@/stores/content-store'
import { analyzeContent, type PipelineProgressEvent } from '@/lib/api'
import { detectSourceFromFile } from '@/lib/source-detector'
import { staggerContainer, fadeInUp } from '@/lib/motion'

export default function HomePage() {
  const router = useRouter()
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false)

  useEffect(() => {
    router.prefetch('/processing')
  }, [router])

  async function startAnalysis(source: File | string) {
    const { signal } = startProcessingRequest()
    const store = useContentStore.getState()
    store.startProcessing(source, typeof source === 'string' ? 'youtube' : detectSourceFromFile(source).sourceType)
    router.push('/processing')

    function onProgress(event: PipelineProgressEvent) {
      // Completion and errors are handled once, by the promise below.
      if (signal.aborted || event.stage === 'done' || event.stage === 'error') return
      store.updateProgress(event)
    }

    try {
      const report = await analyzeContent(source, onProgress, signal)
      if (!signal.aborted) store.setCurrentContent(report)
    } catch (error) {
      if (!signal.aborted) store.setProcessingError(error instanceof Error ? error.message : 'Analysis failed.')
    }
  }

  // Global Keyboard Shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault()
        setIsCommandPaletteOpen((prev) => !prev)
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [])

  return (
    <main className="min-h-dvh flex flex-col" style={{ backgroundColor: 'var(--color-bg)' }}>
      {/* Header — Logo + Command Palette */}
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
              Any content, distilled.
            </h1>
            <p
              className="text-[16px] md:text-[17px] leading-[1.6] tracking-[-0.01em] max-w-[460px]"
              style={{ color: 'var(--color-text-secondary)' }}
            >
              Upload an audio or video file, or paste a public YouTube link.
            </p>
          </motion.div>

          <BackendStatus />

          {/* Integrated Upload Container */}
          <motion.div variants={fadeInUp} className="w-full">
            <UploadContainer onFile={startAnalysis} onUrl={startAnalysis} />
          </motion.div>
        </motion.div>
      </div>

      {/* Command Palette Modal */}
      <CommandPalette
        isOpen={isCommandPaletteOpen}
        onClose={() => setIsCommandPaletteOpen(false)}
        onOpenAnalyzeAnother={() => {}}
      />
    </main>
  )
}
