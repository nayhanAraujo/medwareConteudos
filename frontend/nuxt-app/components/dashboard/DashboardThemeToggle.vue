<template>
  <button type="button" class="dash-button theme-toggle" @click="toggleTheme">
    <i :class="theme === 'dark' ? 'bi bi-sun' : 'bi bi-moon-stars'" aria-hidden="true" />
    {{ theme === 'dark' ? 'Modo claro' : 'Modo escuro' }}
  </button>
</template>

<script setup lang="ts">
const theme = useDashboardTheme()

function toggleTheme() {
  theme.value = theme.value === 'dark' ? 'light' : 'dark'
}
</script>

<style scoped>
.theme-toggle { display: inline-flex; align-items: center; gap: .4rem; white-space: nowrap; }
</style>
