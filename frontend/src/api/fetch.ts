export async function apiFetch(url: string, init?: RequestInit): Promise<Response> {
  const apiKey = localStorage.getItem('quorum_api_key')
    || import.meta.env.VITE_QUORUM_API_KEY

  const headers = new Headers(init?.headers)
  if (!headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }
  if (apiKey) {
    headers.set('X-API-Key', apiKey)
  }

  return fetch(url, { ...init, headers })
}