import { boot } from 'quasar/wrappers'
import axios from 'axios'
import User from '@/services/user'
import Router from '../router'

const api = axios.create({
  baseURL: `${window.location.origin}/api`
})

let refreshPromise = null

// Redirect to login if response is 401 (Unauthenticated)
api.interceptors.response.use(
  response => response, 
  error => {
    // Ensure error.response exists before accessing its properties
    if (!error.response) {
      return Promise.reject(error)
    }

    const originalRequest = error.config
    const requestUrl = '/' + (originalRequest.url || '').replace(/^\/+/, '')

    // **** 401 exceptions to avoid infinite loop

    // 401 after User.refreshToken function call
    if (error.response.status === 401 && requestUrl.endsWith('/users/refreshtoken')) {
      User.clear()
      return Promise.reject(error)
    }

    // 401 after login request
    if (error.response.status === 401 && requestUrl.endsWith('/users/token')) {
      return Promise.reject(error)
    }

    // 401 after settings request (needed since it is called on app loading)
    if (error.response.status === 401 && requestUrl.endsWith('/settings/public')) {
      return Promise.reject(error)
    }

    // 401 after totp
    if (error.response.status === 401 && requestUrl.endsWith('/users/totp')) {
      return Promise.reject(error)
    }

    // 401 after wrong password on profile
    if (error.response.status === 401 && originalRequest.method === 'put' &&
        requestUrl.endsWith('/users/me') && error.response.data?.datas === 'Current password is invalid') {
      return Promise.reject(error)
    }

    // **** End of exceptions

    // All other 401 calls
    if (error.response.status === 401 && !originalRequest.retriedAfterRefresh) {
      originalRequest.retriedAfterRefresh = true
      if (!refreshPromise) {
        refreshPromise = api.get('/users/refreshtoken')
          .catch(err => {
            Router.push('/login')
            return Promise.reject(err)
          })
          .finally(() => {
            refreshPromise = null
          })
      }
      return refreshPromise.then(() => api.request(originalRequest))
    }
    return Promise.reject(error)
  }
)

export default boot(({ app }) => {
  // Inject axios globally
  app.config.globalProperties.$axios = api
})

export { api }
