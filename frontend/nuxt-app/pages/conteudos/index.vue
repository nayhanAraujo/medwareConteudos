<template>
  <div class="content-hub">
    <DsPageHeader
      standard
      title="Gerenciamento de conteudos e banco do assistente"
      subtitle="Escolha o tipo de conteúdo que deseja gerenciar"
      icon="box-seam"
    />

    <div class="max-w-[90rem] mx-auto">
      <DsPageShell class="content-shell" panel-class="content-panel">
        <DsEmptyState v-if="!visibleCards.length" class="content-empty" icon="lock" title="Nenhum módulo disponível" />
        <div v-else class="content-grid grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3">
          <DsHubCard
            v-for="(card, index) in visibleCards"
            :key="card.type"
            class="content-card"
            :title="card.title"
            :desc="card.desc"
            :icon="card.icon"
            :theme-name="card.themeName"
            :interactive="true"
            semantic-surface
            :badge="card.badge"
            :delay-index="index"
            @click="onSelect(card)"
            @keydown.space.self.prevent="onSelect(card)"
          />
        </div>
      </DsPageShell>
    </div>
  </div>
</template>

<script setup lang="ts">
import { contentModules, type ContentModule } from '~/utils/contentNavigation'

definePageMeta({ layout: 'default', themedContent: true })

const { irOuMigracao } = useMigracao()

const auth = useAuthStore()
const hiddenCardTypes = new Set(['modelos_mensagens', 'pacotes', 'modelos'])
const visibleCards = computed(() => contentModules.filter(card => !hiddenCardTypes.has(card.type) && auth.can(card.domain, 'visualizar')))

function onSelect(card: ContentModule) {
  if (auth.can(card.domain, 'visualizar')) irOuMigracao(card.nuxtPath)
}
</script>

<style scoped>
.content-empty :deep(i) { color: var(--color-ds-text-secondary); }
.content-shell { margin-inline: 0; padding: .5rem 0 0; }
.content-shell :deep(.content-panel) { padding: .65rem; background: var(--color-ds-glass); border-color: var(--color-ds-glass-border); box-shadow: none; }
.content-grid :deep(.content-card:hover) { border-color: var(--color-ds-focus); }
.content-grid :deep(.content-card:focus-visible) { outline: 2px solid var(--color-ds-focus); outline-offset: 2px; }
.content-grid { gap: .75rem; }
.content-grid :deep(.content-card) {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  justify-items: start;
  align-content: start;
  min-width: 0;
  min-height: 44px;
  padding: 1rem;
  overflow-wrap: anywhere;
}
.content-card :deep(> span) { position: static; }
.content-card :deep(> div:first-of-type) { margin-bottom: .5rem; }
.content-card :deep(> h3), .content-card :deep(> p) { text-align: left; }

@media (min-width: 1024px) {
  .content-shell { margin-inline: -.25rem; padding: 2rem 1.5rem; }
  .content-shell :deep(.content-panel) { padding: 3rem; }
  .content-grid { gap: 1.5rem; }
  .content-grid :deep(.content-card) { display: flex; padding: 2rem 1.5rem; }
  .content-card :deep(> span) { position: absolute; }
  .content-card :deep(> div:first-of-type) { margin-bottom: 1rem; }
  .content-card :deep(> h3), .content-card :deep(> p) { text-align: center; }
}
</style>
