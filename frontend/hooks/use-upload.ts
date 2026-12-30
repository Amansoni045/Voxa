'use client'

import { useState, useCallback, useRef } from 'react'
import { validateAudioFile, validateYoutubeUrl } from '@/lib/validation'

export function useUpload(onFile: (file: File) => void) {
  const [isDragging, setIsDragging] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const dragCounterRef = useRef(0)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  const handleFileSelect = useCallback((file: File) => {
    const err = validateAudioFile(file)
    if (err) {
      setError(err)
      return
    }
    setError(null)
    onFile(file)
  }, [onFile])

  const handleDrop = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    dragCounterRef.current = 0
    setIsDragging(false)
    const file = e.dataTransfer.files[0]
    if (file) handleFileSelect(file)
  }, [handleFileSelect])

  const handleDragOver = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault()
  }, [])

  const handleDragEnter = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    dragCounterRef.current++
    setIsDragging(true)
  }, [])

  const handleDragLeave = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    dragCounterRef.current--
    if (dragCounterRef.current === 0) setIsDragging(false)
  }, [])

  const openFilePicker = useCallback(() => {
    fileInputRef.current?.click()
  }, [])

  const clearError = useCallback(() => setError(null), [])

  return {
    isDragging,
    error,
    handleFileSelect,
    handleDrop,
    handleDragOver,
    handleDragEnter,
    handleDragLeave,
    openFilePicker,
    fileInputRef,
    clearError,
  }
}

export function useYoutube(onUrl: (url: string) => void) {
  const [url, setUrl] = useState('')
  const [error, setError] = useState<string | null>(null)

  const handleSubmit = useCallback(() => {
    const err = validateYoutubeUrl(url)
    if (err) {
      setError(err)
      return
    }
    setError(null)
    onUrl(url.trim())
  }, [url, onUrl])

  const clearError = useCallback(() => setError(null), [])

  return { url, setUrl, error, handleSubmit, clearError }
}
