<script setup lang="ts">
import StandaloneMrd from '~/components/studio/StandaloneMrd.vue'

definePageMeta({ layout: 'studio', studioAction: 'converter' })
const api = useApi()
provide('mrdProposal', (request: unknown) => api.post('/api/studio/mrd/proposal', request))
</script>

<template>
  <div class="px-3 pb-6">
    <StudioDsPageHeader title="Editor de impressão MRD" icon="bi-printer" />
    <StandaloneMrd />
  </div>
</template>
