import type { ContentType } from '@/types/content'

export function detectSourceFromFile(file: File): { sourceType: ContentType, title: string } {
  const name = file.name.toLowerCase()
  const title = formatFilenameTitle(file.name)
  const ext = '.' + name.split('.').pop()

  const isVideoExt = ['.mp4', '.webm', '.mkv', '.mov', '.avi'].includes(ext)

  if (name.includes('zoom') || name.includes('meet') || name.includes('teams') || name.includes('standup') || name.includes('sync')) {
    return { sourceType: 'meeting', title }
  }
  if (name.includes('podcast') || /\bep\d*/.test(name) || name.includes('episode')) {
    return { sourceType: 'podcast', title }
  }
  if (name.includes('lecture') || name.includes('chapter') || name.includes('class')) {
    return { sourceType: 'lecture', title }
  }
  if (name.includes('interview') || name.includes('qna') || name.includes('qa')) {
    return { sourceType: 'interview', title }
  }

  return {
    sourceType: isVideoExt ? 'video' : 'recording',
    title,
  }
}

function formatFilenameTitle(filename: string): string {
  const base = filename.substring(0, filename.lastIndexOf('.')) || filename
  return base
    .replace(/[-_]/g, ' ')
    .replace(/\b\w/g, (char) => char.toUpperCase())
}
