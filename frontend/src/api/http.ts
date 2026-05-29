import axios from 'axios'

const http = axios.create({
  baseURL: '/api',
  timeout: 30000,
  headers: {
    'Content-Type': 'application/json',
  },
})

http.interceptors.request.use((config) => {
  const apiKey = localStorage.getItem('quorum_api_key')
    || import.meta.env.VITE_QUORUM_API_KEY
  if (apiKey) {
    config.headers['X-API-Key'] = apiKey
  }
  return config
})

http.interceptors.response.use(
  (response) => response.data,
  (error) => {
    if (error.response?.status === 401) {
      const key = prompt('API Key required. Enter your Quorum API key:')
      if (key) {
        localStorage.setItem('quorum_api_key', key)
        error.config.headers['X-API-Key'] = key
        return http.request(error.config)
      }
    }
    const message = error.response?.data?.detail || error.message || 'Unknown error'
    return Promise.reject(new Error(message))
  }
)

export default http