export function validateAudioFile(file: File): string | null {
  const ALLOWED_EXTENSIONS = ['.mp3', '.mp4', '.wav', '.m4a', '.ogg', '.webm', '.mkv', '.mov', '.avi']
  const MAX_FILE_SIZE_BYTES = 100 * 1024 * 1024 // 100 MB
  const ext = '.' + file.name.split('.').pop()?.toLowerCase()

  if (!ALLOWED_EXTENSIONS.includes(ext)) {
    return `That format isn't supported. Try MP3, MP4, WAV, M4A, WEBM or MKV.`
  }
  if (file.size > MAX_FILE_SIZE_BYTES) {
    return `That recording is too large. Try a file under 100 MB.`
  }
  return null
}

export function extractYoutubeId(url: string): string | null {
  try {
    const { protocol, hostname, pathname, searchParams } = new URL(url)
    if (!['https:', 'http:'].includes(protocol)) return null

    let id = ''
    if (hostname === 'youtu.be') {
      id = pathname.slice(1).replace(/\/$/, '')
    } else if (['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com'].includes(hostname)) {
      id = pathname === '/watch'
        ? searchParams.get('v') ?? ''
        : pathname.match(/^\/(?:shorts|embed|live)\/([^/]+)\/?$/)?.[1] ?? ''
    }
    return /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null
  } catch {
    return null
  }
}

export function validateYoutubeUrl(url: string): string | null {
  return extractYoutubeId(url) ? null : 'Please paste a valid YouTube video link.'
}
