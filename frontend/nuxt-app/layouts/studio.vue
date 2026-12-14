<script setup lang="ts">
const { theme, isDark, toggleTheme, initTheme } = useStudioTheme()
const auth = useAuthStore()
const route = useRoute()
const menuOpen = ref(false)
const menuButton = ref<HTMLButtonElement>()
const links = computed(() => {
  const converter = auth.can('studio', 'converter')
  return [
    { to: '/studio', label: 'Início', allowed: true },
    { to: '/studio/converter', label: 'Converter', allowed: converter },
    { to: '/studio/modelos', label: 'Modelos', allowed: auth.can('studio', 'visualizar') },
    { to: '/studio/voz', label: 'Modo voz', allowed: auth.can('studio', 'voz') },
    { to: '/studio/editor', label: 'Editor HTML', allowed: converter },
    { to: '/studio/mrd', label: 'Editor MRD', allowed: converter },
    { to: '/studio/laudos-flex', label: 'Laudos Flex', allowed: converter },
  ].filter(link => link.allowed)
})

useHead({ htmlAttrs: { 'data-studio-theme': theme } })
onMounted(initTheme)
watch(() => route.fullPath, () => { menuOpen.value = false })

function dismissMenu() {
  if (!menuOpen.value) return
  menuOpen.value = false
  menuButton.value?.focus()
}
</script>

<template>
  <div class="studio-shell min-h-screen bg-ds-page font-sans antialiased" :data-theme="theme">
    <a href="#studio-main" class="studio-skip">Ir para o conteúdo</a>
    <header class="studio-nav" @keydown.esc="dismissMenu">
      <div class="studio-nav-row">
        <NuxtLink to="/studio" class="studio-nav-brand">
          <i class="bi bi-file-earmark-code text-ds-primary-accent" aria-hidden="true" />
          Studio 2.0
        </NuxtLink>
        <button ref="menuButton" type="button" class="studio-nav-control studio-menu-toggle"
          :aria-expanded="menuOpen" aria-controls="studio-navigation" @click="menuOpen = !menuOpen">
          <i class="bi bi-list" aria-hidden="true" /> Menu
        </button>
        <nav id="studio-navigation" class="studio-navigation" :class="{ 'is-open': menuOpen }" aria-label="Navegação do Studio">
          <NuxtLink v-for="link in links" :key="link.to" :to="link.to" class="studio-nav-link"
            active-class="" exact-active-class="is-current">
            {{ link.label }}
          </NuxtLink>
        </nav>
        <button type="button" class="studio-nav-control studio-icon-control"
          :aria-label="isDark ? 'Ativar tema claro' : 'Ativar tema escuro'"
          :title="isDark ? 'Modo claro' : 'Modo escuro'" @click="toggleTheme">
          <i :class="isDark ? 'bi bi-sun' : 'bi bi-moon-stars'" aria-hidden="true" />
        </button>
        <NuxtLink to="/" class="studio-nav-control studio-icon-control" title="Voltar ao sistema de conteúdos"
          aria-label="Voltar ao sistema de conteúdos">
          <i class="bi bi-house-door" aria-hidden="true" />
        </NuxtLink>
      </div>
    </header>
    <main id="studio-main" class="min-w-0" tabindex="-1">
      <slot />
    </main>
  </div>
</template>

<style scoped>
.studio-nav-row { display: flex; flex-wrap: wrap; gap: .4rem; align-items: center; max-width: 100rem; margin-inline: auto; padding: .5rem 1rem; }
.studio-nav-brand { display: inline-flex; align-items: center; gap: .4rem; min-height: 44px; margin-inline-end: auto; padding-inline: .2rem; color: var(--color-ds-text); font-family: var(--font-manrope); font-weight: 600; text-decoration: none; }
.studio-nav-control, .studio-nav-link { display: inline-flex; align-items: center; justify-content: center; gap: .35rem; min-height: 44px; min-width: 44px; padding: .45rem .7rem; border: 1px solid var(--color-ds-border); border-radius: var(--radius-ds-btn); background: var(--color-ds-surface-elevated); color: var(--color-ds-text); text-decoration: none; font-size: .875rem; font-weight: 500; }
.studio-icon-control { padding-inline: .45rem; font-size: 1rem; }
.studio-navigation { display: none; order: 1; flex: 1 0 100%; gap: .25rem; }
.studio-navigation.is-open { display: grid; }
.studio-nav-link { justify-content: flex-start; border-color: transparent; background: transparent; color: var(--color-ds-text-secondary); }
.studio-nav-link.is-current { border-color: var(--color-ds-border); background: var(--color-ds-primary-light); color: var(--color-ds-primary-accent); }
.studio-nav-control:hover, .studio-nav-link:hover { border-color: var(--color-ds-border); background: var(--color-ds-surface-secondary); color: var(--color-ds-text); }
.studio-skip { position: fixed; z-index: 100; inset: .5rem auto auto .5rem; translate: 0 -200%; background: var(--color-ds-surface-elevated); color: var(--color-ds-primary-accent); padding: .65rem; border-radius: var(--radius-ds-btn); }
.studio-skip:focus { translate: none; }
@media (min-width: 851px) {
  .studio-nav-row { gap: .5rem; padding-inline: 1.25rem; }
  .studio-menu-toggle { display: none; }
  .studio-navigation, .studio-navigation.is-open { display: flex; flex: 0 1 auto; order: 0; flex-wrap: wrap; }
}
</style>
