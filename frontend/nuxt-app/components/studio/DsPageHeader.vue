<script setup lang="ts">
defineProps<{
  title: string
  subtitle?: string
  icon?: string
}>()
</script>

<template>
  <DsPageHeader standard :show-user-info="false" :title="title" :subtitle="subtitle"
    :icon="icon?.replace(/^bi-/, '')" class="studio-page-header">
    <template v-if="$slots.actions" #actions><slot name="actions" /></template>
  </DsPageHeader>
</template>

<style scoped>
.studio-page-header { width: 100%; max-width: 80rem; margin-inline: auto; padding: 1.25rem 1.25rem 0; }
.studio-page-header :deep(h1 i) { color: var(--color-ds-primary-accent); }
</style>
