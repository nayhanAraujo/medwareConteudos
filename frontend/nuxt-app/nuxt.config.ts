// https://nuxt.com/docs/api/configuration/nuxt-config
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath } from 'node:url'

const applicationVersion = '1.0.0'
const releaseBuild = process.env.NUXT_PUBLIC_RELEASE_BUILD?.trim()
const applicationTitle = `MDW-SGC v${applicationVersion}${releaseBuild ? `+${releaseBuild}` : ''}`
const apiServerBase = process.env.NUXT_API_SERVER_BASE || process.env.DOTNET_API_BASE || 'http://localhost:5080'

export default defineNuxtConfig({
  compatibilityDate: '2025-07-15',
  devtools: { enabled: true },
  modules: ['@pinia/nuxt'],
  css: [
    '~/assets/css/tailwind.css',
    '~/assets/css/app-layout.css',
    '~/assets/css/scripts.css',
    '~/assets/css/notifications.css',
    '~/assets/css/studio-swal.css'
  ],
  vite: {
    plugins: [tailwindcss()],
    optimizeDeps: {
      include: ['sweetalert2']
    },
    server: {
      proxy: {
        '/static': {
          target: apiServerBase,
          changeOrigin: true
        }
      }
    }
  },
  runtimeConfig: {
    // Private runtime-only value. Never put the pilot pin in runtimeConfig.public.
    curadoriaPilotChatSha256: '',
    apiServerBase,
    docsApiBase: process.env.NUXT_DOCS_API_BASE || apiServerBase,
    docsSandboxBase: process.env.NUXT_DOCS_SANDBOX_BASE || 'http://localhost:5081',
    docsPublicBase: process.env.NUXT_DOCS_PUBLIC_BASE || apiServerBase,
    docsSandboxPublicBase: process.env.NUXT_DOCS_SANDBOX_PUBLIC_BASE || 'http://localhost:5081',
    docsSandboxInstanceId: process.env.NUXT_DOCS_SANDBOX_INSTANCE_ID || '',
    docsSupportUrl: process.env.NUXT_DOCS_SUPPORT_URL || '',
    public: {
      apiBase: process.env.NUXT_PUBLIC_API_BASE || '/api-dotnet',
      applicationVersion,
      studioGestures: false,
      studioWakeEnabled: false,
      studioWakeAccessKey: '',
      studioWakeKeyword: '',
      studioWakeModel: '',
      releaseBuild: releaseBuild || null
    }
  },
  nitro: {
    publicAssets: [{
      dir: fileURLToPath(new URL('./node_modules/@mediapipe/tasks-vision', import.meta.url)),
      baseURL: '/studio-gesture-runtime/0.10.32'
    }],
    // /static é servido em runtime pela API (proxy IIS em produção).
    // Não empacotar anexos dos usuários como assets públicos do build.
    devProxy: {
      '/api-dotnet': {
        target: apiServerBase,
        changeOrigin: true,
        prependPath: false,
        rewrite: (path: string) => path.replace(/^\/api-dotnet/, '')
      },
      '/static': {
        target: apiServerBase,
        changeOrigin: true
      }
    }
  },
  app: {
    head: {
      title: applicationTitle,
      titleTemplate: (pageTitle) => pageTitle ? `${pageTitle} · ${applicationTitle}` : applicationTitle,
      link: [
        { rel: 'stylesheet', href: 'https://cdn.jsdelivr.net/npm/bootstrap-icons@1.11.0/font/bootstrap-icons.css' },
        { rel: 'preconnect', href: 'https://fonts.googleapis.com' },
        { rel: 'preconnect', href: 'https://fonts.gstatic.com', crossorigin: '' },
        {
          rel: 'stylesheet',
          href: 'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Manrope:wght@500;600;700&display=swap'
        }
      ]
    }
  }
})
