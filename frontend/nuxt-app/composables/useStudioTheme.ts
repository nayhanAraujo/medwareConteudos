export type StudioThemeMode = 'dark' | 'light'

const STORAGE_KEY = 'medware-theme'

export function useStudioTheme() {
  const shared = useCookie<StudioThemeMode | null>('mdw_dashboard_theme', {
    path: '/', sameSite: 'lax', maxAge: 60 * 60 * 24 * 365
  })
  const preference = useCookie<StudioThemeMode | null>('mdw_studio_theme', {
    path: '/', sameSite: 'lax', maxAge: 60 * 60 * 24 * 365
  })
  const theme = useDashboardTheme((shared.value ?? preference.value) === 'light' ? 'light' : 'dark')

  const isDark = computed(() => theme.value === 'dark')

  const setTheme = (mode: StudioThemeMode) => {
    theme.value = mode
    preference.value = mode
    shared.value = mode
    if (import.meta.client) {
      try { localStorage.setItem(STORAGE_KEY, mode) } catch { /* A preferência continua disponível pelo cookie. */ }
    }
  }

  const toggleTheme = () => {
    setTheme(theme.value === 'dark' ? 'light' : 'dark')
  }

  const initTheme = () => {
    if (shared.value || preference.value) return
    try {
      const legacy = localStorage.getItem(STORAGE_KEY)
      if (legacy === 'light' || legacy === 'dark') setTheme(legacy)
    } catch { /* Mantém o tema inicial. */ }
  }

  return { theme, isDark, setTheme, toggleTheme, initTheme }
}
