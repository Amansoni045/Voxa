let activeRequest: AbortController | null = null

export function startProcessingRequest() {
  activeRequest?.abort()
  activeRequest = new AbortController()
  return activeRequest
}

export function cancelProcessingRequest() {
  activeRequest?.abort()
  activeRequest = null
}
