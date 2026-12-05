<template>
  <div>
    <DsPageHeader title="Exportação de banco de dados" icon="database-down" />
    <DsPageShell>
      <DsAlert variant="info">
        A exportação de bancos Firebird agora é feita pelo aplicativo MDW Conteúdos - Exportador Firebird para Windows.
        Solicite o instalador à equipe responsável.
      </DsAlert>
      <DsButton class="mt-4" to="/configuracoes" variant="secondary">Voltar para configurações</DsButton>
    </DsPageShell>
  </div>
</template>

<script setup lang="ts">
definePageMeta({ layout: 'default' })
</script>
