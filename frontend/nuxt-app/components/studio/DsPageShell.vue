<script setup lang="ts">
defineProps<{ wide?: boolean }>()
</script>

<template>
  <div class="mx-auto min-w-0 pb-6" :class="wide ? 'w-full px-3 sm:px-5' : 'max-w-7xl px-5'">
    <slot />
  </div>
</template>
