import { cancelProcessingRequest } from '@/lib/processing-request'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { type ContentAnalysis, type ContentMetadata, type QAPair, type ContentType, type ProcessingStatus } from '@/types/content'
import { generateId } from '@/lib/utils'

export type RealStage =
  | 'connecting'
  | 'uploading'
  | 'preparing'
  | 'loading_model'
  | 'transcribing'
  | 'understanding'
  | 'generating_report'
  | 'done'
  | 'error'

interface ContentStore {
  // Current active content being processed or displayed
  currentContent: ContentAnalysis | null
  setCurrentContent: (content: ContentAnalysis | null) => void

  // Backward compatibility alias
  currentMeeting: ContentAnalysis | null
  setCurrentMeeting: (content: ContentAnalysis | null) => void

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
  markBackendResponse: () => void
  stageMessage: string
  stageDetail: string | null
  failedStage: string | null
  isBackgrounded: boolean

  setProcessingFile: (name: string | null, sourceType?: ContentType) => void
  setProcessingUrl: (url: string | null, sourceType?: ContentType) => void
  setYoutubeProvider: (provider: 'gemini' | 'download' | null) => void
  updateProcessingMetadata: (meta: Partial<ContentMetadata> & { title?: string }) => void
  setProcessingError: (error: string | null, failedStage?: string) => void
  setActiveStage: (stage: RealStage, message: string, detail?: string) => void
  setIsBackgrounded: (isBg: boolean) => void
  resetProcessing: () => void

  // Action item completion state
  completedItems: Record<string, boolean>
  toggleItem: (id: string) => void

  // Q&A history per content item
  chatHistory: Record<string, QAPair[]>
  addQAPair: (contentId: string, pair: Omit<QAPair, 'id' | 'timestamp'>) => void
  getChatHistory: (contentId: string) => QAPair[]
}

const EMPTY_CHAT_ARRAY: QAPair[] = []

export const useContentStore = create<ContentStore>()(
  persist(
    (set, get) => ({
      currentContent: null,
      setCurrentContent: (content) =>
        set({
          currentContent: content,
          currentMeeting: content,
          processingStatus: content ? 'done' : 'idle',
          processingError: null,
          activeStage: content ? 'done' : 'preparing',
          isBackgrounded: false,
        }),

      currentMeeting: null,
      setCurrentMeeting: (content) =>
        set({
          currentContent: content,
          currentMeeting: content,
          processingStatus: content ? 'done' : 'idle',
          processingError: null,
          activeStage: content ? 'done' : 'preparing',
          isBackgrounded: false,
        }),

      processingFile: null,
      processingUrl: null,
      processingSourceType: null,
      processingStatus: 'idle',
      processingError: null,

      observedStages: [],
      youtubeProvider: null,
      processingMetadata: null,
      lastBackendResponseAt: null,
      markBackendResponse: () => set({ lastBackendResponseAt: Date.now() }),
      activeStage: 'connecting',
      stageMessage: 'Initializing analysis...',
      stageDetail: null,
      failedStage: null,
      isBackgrounded: false,

      setProcessingFile: (name, sourceType = 'recording') =>
        set({
          processingFile: name,
          processingUrl: null,
          processingSourceType: sourceType,
          processingStatus: name ? 'processing' : 'idle',
          processingError: null,
          activeStage: 'connecting',
          observedStages: [],
          youtubeProvider: null,
          processingMetadata: null,
          lastBackendResponseAt: null,
          stageMessage: 'Connecting to the backend',
          stageDetail: 'Analysis has not started.',
          failedStage: null,
          isBackgrounded: false,
        }),

      setProcessingUrl: (url, sourceType = 'youtube') =>
        set({
          processingUrl: url,
          processingFile: null,
          processingSourceType: sourceType,
          processingStatus: url ? 'processing' : 'idle',
          processingError: null,
          activeStage: 'connecting',
          observedStages: [],
          youtubeProvider: null,
          processingMetadata: null,
          lastBackendResponseAt: null,
          stageMessage: 'Connecting to the backend',
          stageDetail: 'Analysis has not started.',
          failedStage: null,
          isBackgrounded: false,
        }),

      setYoutubeProvider: (provider) => set({ youtubeProvider: provider }),
      updateProcessingMetadata: (meta) =>
        set((state) => ({
          processingMetadata: { ...(state.processingMetadata ?? {}), ...meta },
        })),

      setProcessingError: (error, failedStage = undefined) =>
        set({
          processingError: error,
          processingStatus: error ? 'error' : 'idle',
          activeStage: 'error',
          failedStage: failedStage ?? get().activeStage,
        }),

      setActiveStage: (stage, message, detail) =>
        set({
          activeStage: stage,
          observedStages: get().observedStages.includes(stage) ? get().observedStages : [...get().observedStages, stage],
          stageMessage: message,
          stageDetail: detail ?? null,
          processingStatus: stage === 'done' ? 'done' : stage === 'error' ? 'error' : 'processing',
        }),

      setIsBackgrounded: (isBg) => set({ isBackgrounded: isBg }),

      resetProcessing: () => {
        cancelProcessingRequest()
        set({
          processingFile: null,
          processingUrl: null,
          processingSourceType: null,
          processingStatus: 'idle',
          processingError: null,
          activeStage: 'preparing',
          observedStages: [],
          youtubeProvider: null,
          processingMetadata: null,
          lastBackendResponseAt: null,
          stageMessage: '',
          stageDetail: null,
          failedStage: null,
          isBackgrounded: false,
        })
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
      getChatHistory: (contentId) => get().chatHistory[contentId] ?? EMPTY_CHAT_ARRAY,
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

export const useMeetingStore = useContentStore
