import { getBackendApiUrl } from './api'
import { getSectionResult, type ContentAnalysis } from '@/types/content'

export async function downloadReport(content: ContentAnalysis, format: 'pdf' | 'docx' | 'md') {
  function sectionText(value: ContentAnalysis['summary']) {
    const section = getSectionResult(value)
    return section.content || section.reason || (section.status === 'FAILED' ? 'Unavailable' : 'None found')
  }

  // Send only the visible report, without the transcript, chat, or provider details.
  const response = await fetch(`${getBackendApiUrl()}/export/${format}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: content.title,
      summary: sectionText(content.summary),
      key_decisions: sectionText(content.key_decisions),
      action_items: sectionText(content.action_items),
      questions: sectionText(content.questions),
    }),
  })
  if (!response.ok) throw new Error('Could not export this report.')

  const url = URL.createObjectURL(await response.blob())
  const link = document.createElement('a')
  link.href = url
  link.download = `voxa-report.${format}`
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
