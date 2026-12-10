export type DashboardTheme = 'dark' | 'light'

export function useDashboardTheme(initial: DashboardTheme = 'dark') {
  return useState<DashboardTheme>('dashboard-theme', () => initial)
}
