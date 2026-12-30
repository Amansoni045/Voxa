import { cancelProcessingRequest } from '@/lib/processing-request'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { type ContentAnalysis, type ContentMetadata, type QAPair, type ContentType, type ProcessingStatus } from '@/types/content'
import { generateId } from '@/lib/utils'

import type { PipelineProgressEvent } from '@/lib/api'

export type RealStage = PipelineProgressEvent['stage']

const idle = {
  processingFile: null,
  processingUrl: null,
  processingSourceType: null,
  processingStatus: 'idle',
  processingError: null,
  activeStage: 'connecting',
  observedStages: [],
  youtubeProvider: null,
  processingMetadata: null,
  lastBackendResponseAt: null,
  stageMessage: '',
  stageDetail: null,
  startedAt: 0,
  stageStartedAt: 0,
} satisfies Partial<ContentStore>

interface ContentStore {
  // Current active content being processed or displayed
  currentContent: ContentAnalysis | null
  setCurrentContent: (content: ContentAnalysis | null) => void

  // Processing state & Real-Time Pipeline Progress
  processingFile: string | null
  processingUrl: string | null
  processingSourceType: ContentType | null
  processingStatus: ProcessingStatus
  processingError: string | null

  activeStage: RealStage
  observedStages: RealStage[]
  youtubeProvider: 'gemini' | 'download' | null
  processingMetadata: (Partial<ContentMetadata> & { title?: string }) | null
  lastBackendResponseAt: number | null
  stageMessage: string
  stageDetail: string | null
  startedAt: number
  stageStartedAt: number
  startProcessing: (source: File | string, sourceType: ContentType) => void
  updateProgress: (event: PipelineProgressEvent) => void
  setProcessingError: (message: string) => void
  resetProcessing: () => void

  // Action item completion state
  completedItems: Record<string, boolean>
  toggleItem: (id: string) => void

  // Q&A history per content item
  chatHistory: Record<string, QAPair[]>
  addQAPair: (contentId: string, pair: Omit<QAPair, 'id' | 'timestamp'>) => void
}

export const useContentStore = create<ContentStore>()(
  persist(
    (set) => ({
      ...idle,
      currentContent: null,
      setCurrentContent: (content) => set({
        currentContent: content,
        processingStatus: content ? 'done' : 'idle',
        processingError: null,
        activeStage: content ? 'done' : 'connecting',
      }),

      startProcessing: (source, sourceType) => {
        const now = Date.now()
        set({
          ...idle,
          currentContent: null,
          processingFile: typeof source === 'string' ? null : source.name,
          processingUrl: typeof source === 'string' ? source : null,
          processingSourceType: sourceType,
          processingStatus: 'processing',
          stageMessage: 'Connecting to the backend',
          stageDetail: 'Analysis has not started.',
          startedAt: now,
          stageStartedAt: now,
        })
      },

      updateProgress: (event) => {
        const now = Date.now()
        if (event.heartbeat) return set({ lastBackendResponseAt: now })
        const { stage, message, detail, metadata, youtubeProvider } = event
        set(state => ({
          activeStage: stage,
          stageMessage: message,
          stageDetail: detail ?? null,
          stageStartedAt: stage === state.activeStage && message === state.stageMessage ? state.stageStartedAt : now,
          observedStages: state.observedStages.includes(stage) ? state.observedStages : [...state.observedStages, stage],
          youtubeProvider: youtubeProvider ?? state.youtubeProvider,
          processingMetadata: metadata ? { ...state.processingMetadata, ...metadata } : state.processingMetadata,
          lastBackendResponseAt: ['connecting', 'uploading'].includes(stage) ? state.lastBackendResponseAt : now,
        }))
      },

      setProcessingError: (message) => set({
        processingStatus: 'error',
        processingError: message,
        activeStage: 'error',
      }),

      resetProcessing: () => {
        cancelProcessingRequest()
        set(idle)
      },

      completedItems: {},
      toggleItem: (id) =>
        set((state) => ({
          completedItems: {
            ...state.completedItems,
            [id]: !state.completedItems[id],
          },
        })),

      chatHistory: {},
      addQAPair: (contentId, pair) => {
        const newPair: QAPair = {
          ...pair,
          id: generateId(),
          timestamp: new Date(),
        }
        set((state) => ({
          chatHistory: {
            ...state.chatHistory,
            [contentId]: [...(state.chatHistory[contentId] ?? []), newPair],
          },
        }))
      },
    }),
    {
      name: 'voxa-content-store-v2',
      partialize: (state) => ({
        completedItems: state.completedItems,
        chatHistory: state.chatHistory,
      }),
    }
  )
)
