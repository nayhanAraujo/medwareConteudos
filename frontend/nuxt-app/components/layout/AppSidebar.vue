<template>
  <aside class="app-sidebar w-64 flex-shrink-0 flex flex-col font-sans" :data-sidebar-theme="theme">
    <div class="app-sidebar-brand px-6 py-5 flex justify-center border-b">
      <LayoutAppBrandLogo />
    </div>
    <nav class="flex-1 overflow-y-auto py-2">
      <NuxtLink
        v-for="item in menu"
        :key="item.path"
        :to="item.path"
        :title="item.label"
        :aria-label="item.label"
        @click="$emit('navigate')"
        class="flex items-center px-6 py-3.5 text-sm font-medium no-underline transition-all border-l-4"
        :class="{ 'sidebar-active': isMenuActive(route.path, item) }"
        :aria-current="isMenuActive(route.path, item) ? 'page' : undefined"
      >
        <i :class="`bi bi-${item.icon} text-lg w-6 mr-3 text-center`" />
        <span>{{ item.label }}</span>
      </NuxtLink>
    </nav>
    <div class="sidebar-footer border-t">
      <DashboardThemeToggle class="sidebar-theme-toggle" />
      <a
        href="#"
        title="Sair"
        aria-label="Sair"
        class="flex items-center px-6 py-3.5 text-sm font-medium no-underline border-l-4 transition-all"
        @click.prevent="onLogout"
      >
        <i class="bi bi-box-arrow-left text-lg w-6 mr-3 text-center" />
        <span>Sair</span>
      </a>
    </div>
  </aside>
</template>

<script setup lang="ts">
import type { DashboardTheme } from '~/composables/useDashboardTheme'

defineProps<{ theme: DashboardTheme }>()
defineEmits<{ navigate: [] }>()

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const swal = useSwal()
const menu = useAppMenu()

async function onLogout() {
  const r = await swal.confirm('Deseja sair do sistema?', 'Logout')
  if (r.isConfirmed) {
    auth.logout()
    await router.push('/login')
  }
}
</script>

<style scoped>
.app-sidebar {
  --sidebar-bg: #141e2e;
  --sidebar-text: #edf4ff;
  --sidebar-hover: #2a3d5b;
  --sidebar-accent: #8bb8ff;
  --sidebar-border: #33435b;
  background: var(--sidebar-bg);
  color: var(--sidebar-text);
}
.app-sidebar[data-sidebar-theme="light"] {
  --sidebar-bg: #e4ecf7;
  --sidebar-text: #17263b;
  --sidebar-hover: #dbe7f8;
  --sidebar-accent: #1d56ad;
  --sidebar-border: #c4d0df;
}
.app-sidebar-brand, .sidebar-footer { border-color: var(--sidebar-border); }
.app-sidebar-brand :deep(span) { color: var(--sidebar-text); }
.app-sidebar a, .app-sidebar .sidebar-theme-toggle { color: inherit; border-left-color: transparent; }
.app-sidebar .sidebar-theme-toggle { width: 100%; min-height: 44px; padding: .75rem 1.5rem; gap: .75rem; background: transparent; border: 0; border-left: 4px solid transparent; border-radius: 0; font-size: .875rem; font-weight: 500; }
.app-sidebar a:is(:hover, .sidebar-active), .app-sidebar .sidebar-theme-toggle:hover { background: var(--sidebar-hover); border-left-color: var(--sidebar-accent); }
.app-sidebar :is(a, button):focus-visible { outline: 2px solid var(--sidebar-accent); outline-offset: -3px; }
</style>
