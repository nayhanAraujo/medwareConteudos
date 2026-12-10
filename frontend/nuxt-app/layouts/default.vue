<template>
  <div class="mobile-menu-layout flex h-screen w-full" :class="{ 'permissions-layout': route.meta.permissionsWorkspace || route.meta.compactWorkspace, 'dashboard-layout': route.meta.dashboardWorkspace }"
    :data-theme="theme" @keydown.esc="closeMenu">
    <div class="mobile-nav">
      <button ref="menuButton" type="button" class="dash-button font-sans" :aria-expanded="menuOpen"
        aria-controls="workspace-navigation" @click="menuOpen = !menuOpen">
        <i class="bi bi-list" aria-hidden="true" /> Menu
      </button>
    </div>
    <LayoutAppSidebar id="workspace-navigation" :theme="theme"
      :class="{ 'workspace-navigation-open': menuOpen }" @navigate="closeMenu" />
    <main class="flex-1 overflow-y-auto font-sans" :class="route.meta.dashboardWorkspace ? 'dashboard-main p-5' : [route.meta.themedContent ? 'ds-themed-content' : 'app-main-glass', route.meta.permissionsWorkspace || route.meta.compactWorkspace ? 'permissions-main' : 'p-5']">
      <slot />
    </main>
  </div>
</template>

<script setup lang="ts">
import type { DashboardTheme } from '~/composables/useDashboardTheme'

const route = useRoute()
const preference = useCookie<DashboardTheme>('mdw_dashboard_theme', {
  path: '/',
  sameSite: 'lax',
  maxAge: 60 * 60 * 24 * 365
})
const theme = useDashboardTheme(preference.value === 'light' ? 'light' : 'dark')
watch(theme, value => { preference.value = value })
const menuOpen = ref(false)
const menuButton = ref<HTMLButtonElement>()

function closeMenu() {
  if (!menuOpen.value) return
  menuOpen.value = false
  menuButton.value?.focus()
}

watch(() => route.path, () => { menuOpen.value = false })
</script>

<style scoped>
.permissions-layout :deep(.permissions-main) { min-width: 0; padding: 48px; }
@media (max-width: 1023px) {
  .permissions-layout :deep(.permissions-main) { padding: 12px; }
}
</style>

<style>
.dashboard-layout {
  color-scheme: dark;
  --dash-bg: #0f1726;
  --dash-surface: #182435;
  --dash-border: #33435b;
  --dash-text: #edf4ff;
  --dash-muted: #b8c6da;
  --dash-nav: #141e2e;
  --dash-button: #1e2c42;
  --dash-button-border: #617695;
  --dash-hover: #2a3d5b;
  --dash-focus: #8bb8ff;
  --dash-grid: #42546d;
  --dash-scroll: #627da6;
  --dash-positive: #75e8ae;
  --dash-negative: #ffacba;
  --dash-blue: #77a9ff;
  --dash-cyan: #55d5f0;
  --dash-green: #61dfa1;
  --dash-indigo: #a4a8ff;
  --dash-plum: #e3b5ff;
  --dash-orange: #ffc17c;
  --dash-violet: #ba9fff;
  --dash-rose: #ff9eac;
  --dash-slate: #b7c8dc;
  --dash-teal: #57e3d1;
  --dash-bars: #549dfd;
  background: var(--dash-bg);
}
.dashboard-layout[data-theme="light"] {
  color-scheme: light;
  --dash-bg: #eef3fa;
  --dash-surface: #fff;
  --dash-border: #c4d0df;
  --dash-text: #17263b;
  --dash-muted: #455975;
  --dash-nav: #e4ecf7;
  --dash-button: #f5f8fd;
  --dash-button-border: #788da8;
  --dash-hover: #dbe7f8;
  --dash-focus: #1d56ad;
  --dash-grid: #c4d0df;
  --dash-scroll: #637a97;
  --dash-positive: #13623c;
  --dash-negative: #a62c43;
  --dash-blue: #215ba8;
  --dash-cyan: #086478;
  --dash-green: #196540;
  --dash-indigo: #494cb0;
  --dash-plum: #7c3888;
  --dash-orange: #8c4817;
  --dash-violet: #7043a5;
  --dash-rose: #aa3451;
  --dash-slate: #4b607d;
  --dash-teal: #126b61;
  --dash-bars: #3474cc;
}
.dashboard-layout .dashboard-main {
  min-width: 0;
  color: var(--dash-text);
  --color-ds-text: var(--dash-text);
  --color-ds-text-secondary: var(--dash-muted);
  --color-ds-primary: var(--dash-blue);
  --color-ds-surface: var(--dash-surface);
  --color-ds-border: var(--dash-border);
}
.mobile-menu-layout { height: 100dvh; flex-direction: column; }
.mobile-menu-layout > main { min-width: 0; min-height: 0; }
.mobile-nav { padding: .5rem .85rem; border-bottom: 1px solid var(--dash-border, #c4d0df); background: var(--dash-nav, #e4ecf7); }
.mobile-menu-layout[data-theme="dark"] .mobile-nav { background: #141e2e; border-color: #33435b; }
.mobile-nav button { min-width: 44px; min-height: 44px; padding: .4rem .65rem; border: 1px solid var(--dash-button-border, #788da8); border-radius: .39rem; background: var(--dash-button, #f5f8fd); color: var(--dash-text, #17263b); font-size: .76rem; }
.mobile-menu-layout :focus-visible { outline: 2px solid var(--dash-focus, #1d56ad); outline-offset: 2px; }
.mobile-menu-layout #workspace-navigation { display: none; width: 100%; max-height: 48dvh; overflow: auto; }
.mobile-menu-layout #workspace-navigation.workspace-navigation-open { display: flex; }
.mobile-menu-layout .app-sidebar-brand { display: none; }
.mobile-menu-layout #workspace-navigation a { min-height: 44px; }
.mobile-menu-layout #workspace-navigation a:focus-visible { outline-offset: -3px; }
.dashboard-layout #workspace-navigation { background: var(--dash-nav); border-bottom: 1px solid var(--dash-border); }
.dashboard-layout .app-sidebar-brand span { color: var(--dash-text); }
.dashboard-layout .dash-panel { background: var(--dash-surface); border: 1px solid var(--dash-border); border-radius: .7rem; }
.dashboard-layout .dash-chart-panel { padding: .85rem; min-width: 0; }
.dashboard-layout .dash-chart-title { color: var(--dash-text); font-size: .88rem; font-weight: 700; margin: 0; }
.dashboard-layout .dash-muted { color: var(--dash-muted); margin: .65rem 0 0; font-size: .82rem; }
.dashboard-layout .dash-state { display: flex; flex-wrap: wrap; align-items: center; gap: .55rem; padding: .7rem; margin: .35rem 0 0; font-size: .82rem; }
.dashboard-layout .dash-state p { margin: 0; }
.dashboard-layout .dash-button { background: var(--dash-button); color: var(--dash-text); border: 1px solid var(--dash-button-border); padding: .39rem .55rem; border-radius: .39rem; font-size: .76rem; min-width: 44px; min-height: 44px; }
.dashboard-layout .dash-button:hover:not(:disabled) { background: var(--dash-hover); }
.dashboard-layout .dash-button:disabled { opacity: .65; }
.dashboard-layout :focus-visible { outline: 2px solid var(--dash-focus); outline-offset: 2px; }
@media (min-width: 851px) {
  .mobile-menu-layout { flex-direction: row; }
  .mobile-nav { display: none; }
  .mobile-menu-layout #workspace-navigation { display: flex; width: 16rem; max-height: none; overflow: visible; }
  .mobile-menu-layout .app-sidebar-brand { display: flex; }
  .dashboard-layout #workspace-navigation { border-right: 1px solid var(--dash-border); border-bottom: 0; }
}
</style>
