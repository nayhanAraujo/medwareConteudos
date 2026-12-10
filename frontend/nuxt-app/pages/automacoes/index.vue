<script setup lang="ts">
definePageMeta({ compactWorkspace: true, mobileMenu: true })
useHead({ title: 'Automações | MDW' })
</script>
<template>
  <div class="space-y-6">
    <DsPageHeader title="Automações" subtitle="Integrações e acompanhamento das rotinas do sistema." icon="diagram-3" />
    <section class="rounded-2xl border border-slate-200 bg-white p-4 min-[851px]:p-6 max-w-3xl">
      <h2 class="font-semibold text-xl mb-2">ChatFast</h2>
      <p class="text-slate-600 mb-5">Relatórios do bot e registros de respostas dos gestores. A operação dos cartões continua no Power Automate.</p>
      <div class="chatfast-links">
        <NuxtLink to="/automacoes/chatfast/gestao">Gestão e importação</NuxtLink>
        <NuxtLink to="/automacoes/chatfast/diario">Relatório diário público</NuxtLink>
        <NuxtLink to="/automacoes/chatfast/semanal">Relatório semanal público</NuxtLink>
      </div>
    </section>
  </div>
</template>

<style scoped>
.chatfast-links { display: grid; gap: .25rem; }
.chatfast-links a { display: flex; align-items: center; min-height: 44px; min-width: 44px; overflow-wrap: anywhere; }
@media (min-width: 851px) {
  .chatfast-links { display: flex; flex-wrap: wrap; gap: 1rem; }
  .chatfast-links a { display: inline; min-height: 0; min-width: 0; }
}
</style>
