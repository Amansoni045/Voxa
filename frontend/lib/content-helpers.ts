import type { ContentType } from '@/types/content'

export function getContentTypeBadge(type: ContentType): string {
  switch (type) {
    case 'youtube':
      return 'YouTube'
    case 'meeting':
      return 'Meeting'
    case 'podcast':
      return 'Podcast'
    case 'lecture':
      return 'Lecture'
    case 'interview':
      return 'Interview'
    case 'video':
      return 'Video'
    case 'recording':
    default:
      return 'Recording'
  }
}

function sourceLabel(type: ContentType) {
  return type === 'youtube' ? 'Video' : getContentTypeBadge(type)
}

export function getOverviewSectionLabel(type: ContentType) {
  return `${sourceLabel(type)} Overview`
}

export function getAskHeaderLabel(type: ContentType) {
  return `Ask about this ${sourceLabel(type).toLowerCase()}`
}

export function getTranscriptEmptyMessage(type: ContentType) {
  return `No transcript available for this ${sourceLabel(type).toLowerCase()}.`
}

export function getAskPlaceholder(type: ContentType): string {
  switch (type) {
    case 'youtube':
      return 'What happened in this video?'
    case 'meeting':
      return 'What was decided in this meeting?'
    case 'podcast':
      return 'What were the main podcast takeaways?'
    case 'lecture':
      return 'What are the core concepts in this lecture?'
    case 'interview':
      return 'What did the interviewee conclude?'
    case 'video':
      return 'Summarize key points in this video...'
    case 'recording':
    default:
      return 'Ask a question about this recording...'
  }
}

export function getDecisionsEmptyMessage(type: ContentType): string {
  switch (type) {
    case 'meeting':
      return 'Nothing was decided — at least not out loud.'
    case 'youtube':
    case 'video':
      return 'No key conclusions or decisions were highlighted in this video.'
    case 'podcast':
      return 'No specific decisions outlined in this episode.'
    case 'lecture':
      return 'No formal decisions recorded for this session.'
    case 'interview':
    case 'recording':
    default:
      return 'No explicit decisions identified.'
  }
}

export function getActionsEmptyMessage(type: ContentType): string {
  switch (type) {
    case 'meeting':
      return 'No tasks came out of this meeting.'
    case 'youtube':
    case 'video':
      return 'No action items or next steps in this video.'
    case 'podcast':
    case 'lecture':
    case 'interview':
    case 'recording':
    default:
      return 'No action items extracted from this content.'
  }
}
