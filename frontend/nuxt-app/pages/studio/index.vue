<script setup lang="ts">
definePageMeta({ themedContent: true })

const router = useRouter()
const auth = useAuthStore()
const store = useConversionStore()
const { toast } = useStudioSwal()
const theme = useDashboardTheme()
useHead({ htmlAttrs: { 'data-studio-theme': theme } })
const canConvert = computed(() => auth.can('studio', 'converter'))
const tools = computed(() => [
  { to: '/studio/modelos', title: 'Modelos', icon: 'bi-layout-split', allowed: auth.can('studio', 'visualizar'),
    description: 'Organize seções e medidas do catálogo em duas colunas.' },
  { to: '/studio/voz', title: 'Modo voz', icon: 'bi-mic', allowed: auth.can('studio', 'voz'),
    description: 'Monte ou edite a estrutura de um laudo por voz ou texto.' },
  { to: '/studio/editor', title: 'Editor HTML', icon: 'bi-code-slash', allowed: canConvert.value,
    description: 'Revise e edite o HTML de modelos do LaudosUX.' },
  { to: '/studio/mrd', title: 'Editor MRD', icon: 'bi-printer', allowed: canConvert.value,
    description: 'Edite impressos do Laudos Flex e do LaudosUX diretamente pelo arquivo.' },
  { to: '/studio/laudos-flex', title: 'Laudos Flex', icon: 'bi-file-earmark-code', allowed: canConvert.value,
    description: 'Edite o formulário e as funções de um modelo VBScript local.' },
].filter(tool => tool.allowed))
const steps = [
  { title: 'Envie uma imagem', icon: 'bi-image', text: 'Selecione o layout do laudo.' },
  { title: 'Gere o HTML', icon: 'bi-stars', text: 'O Studio analisa a imagem e gera o código.' },
  { title: 'Revise o resultado', icon: 'bi-display', text: 'Confira os campos na prévia e no editor.' },
  { title: 'Exporte o script', icon: 'bi-download', text: 'Baixe o arquivo para usar no LaudosUX.' },
]

const onFileSelect = (file: File) => {
  sessionStorage.setItem('pendingImageName', file.name)

  const reader = new FileReader()
  reader.onload = () => {
    sessionStorage.setItem('pendingImageData', reader.result as string)
    router.push('/studio/converter')
  }
  reader.readAsDataURL(file)
  toast(`Imagem "${file.name}" selecionada`, 'success')
}
</script>

<template>
  <div class="studio-home">
    <DsPageHeader standard :show-user-info="false"
      title="Studio 2.0"
      subtitle="Crie, revise e converta modelos de laudo."
      icon="code-slash"
    />
    <nav class="studio-surface studio-tabs mb-4" aria-label="Ferramentas do Studio">
      <NuxtLink to="/studio" class="studio-tab" exact-active-class="is-current"><i class="bi bi-house" aria-hidden="true" /> Início</NuxtLink>
      <NuxtLink v-if="canConvert" to="/studio/converter" class="studio-tab"><i class="bi bi-image" aria-hidden="true" /> Converter</NuxtLink>
      <NuxtLink v-for="tool in tools" :key="tool.to" :to="tool.to" class="studio-tab">
        <i :class="['bi', tool.icon]" aria-hidden="true" /> {{ tool.title }}
      </NuxtLink>
    </nav>
    <div class="studio-home-grid" :class="{ 'has-converter': canConvert }">
        <section v-if="canConvert" class="studio-surface studio-converter" aria-labelledby="studio-image-title">
          <h2 id="studio-image-title" class="mb-2 font-manrope text-lg font-semibold">Conversor de imagem para HTML</h2>
          <p class="mb-3 text-sm text-ds-text-secondary">Envie a imagem de um laudo para revisar os campos e gerar o modelo.</p>
          <StudioImageUploadZone @select="onFileSelect" />
          <NuxtLink to="/studio/converter" class="studio-convert-link">
            <i class="bi bi-arrow-right" aria-hidden="true" /> Ir para conversão
          </NuxtLink>
        </section>
        <div v-if="tools.some(tool => ['/studio/voz', '/studio/laudos-flex', '/studio/mrd'].includes(tool.to))" class="grid min-w-0 gap-4">
        <section v-for="tool in tools.filter(item => ['/studio/voz', '/studio/laudos-flex', '/studio/mrd'].includes(item.to))" :key="tool.to"
          class="studio-surface studio-tool">
          <span class="studio-tool-icon" :class="tool.to.endsWith('/voz') ? 'voice-icon' : 'flex-icon'">
            <i :class="['bi', tool.icon]" aria-hidden="true" />
          </span>
          <div class="min-w-0">
            <h2 class="mb-1 font-manrope text-base font-semibold">{{ tool.title }}</h2>
            <p class="mb-2 text-sm text-ds-text-secondary">{{ tool.description }}</p>
            <NuxtLink :to="tool.to" class="studio-tool-link">Abrir {{ tool.title }} <i class="bi bi-arrow-right" aria-hidden="true" /></NuxtLink>
          </div>
        </section>
        </div>
      </div>
      <section v-if="canConvert" class="studio-surface mt-4" aria-labelledby="studio-process-title">
        <h2 id="studio-process-title" class="mb-3 font-manrope text-lg font-semibold">Como funciona</h2>
        <ol class="studio-steps">
          <li v-for="step in steps" :key="step.title">
            <i :class="['bi', step.icon]" aria-hidden="true" />
            <div><h3 class="mb-1 font-manrope text-sm font-semibold">{{ step.title }}</h3>
              <p class="mb-0 text-sm text-ds-text-secondary">{{ step.text }}</p></div>
          </li>
        </ol>
      </section>
      <section v-if="store.history.length" aria-labelledby="studio-history-title" class="studio-surface mt-4">
        <h2 id="studio-history-title" class="mb-3 font-manrope text-base font-semibold">Histórico da sessão</h2>
        <div class="divide-y divide-ds-divider">
          <div
            v-for="item in store.history"
            :key="item.id"
            class="flex min-w-0 flex-wrap items-center justify-between gap-2 py-3"
          >
            <div class="min-w-0 flex-1">
              <p class="mb-1 break-all font-medium text-ds-text">{{ item.sourceFileName }}</p>
              <p class="text-xs text-ds-muted">{{ new Date(item.convertedAt).toLocaleString('pt-BR') }}</p>
            </div>
            <NuxtLink :to="`/studio/resultado/${item.id}`" :aria-label="'Ver ' + item.sourceFileName"
              class="inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-ds-btn px-2 text-ds-primary-accent">
              <i class="bi bi-eye" aria-hidden="true" /> Ver
            </NuxtLink>
          </div>
        </div>
      </section>
  </div>
</template>

<style scoped>
.studio-home { min-width: 0; overflow-wrap: anywhere; }
.studio-surface { min-width: 0; padding: 1rem; background: var(--color-ds-surface-elevated); border: 1px solid var(--color-ds-border); border-radius: 1rem; box-shadow: var(--shadow-ds); }
.studio-tabs { display: flex; flex-wrap: wrap; gap: .25rem; padding: .4rem; }
.studio-tab, .studio-tool-link, .studio-convert-link { display: inline-flex; align-items: center; justify-content: center; gap: .5rem; min-height: 44px; min-width: 44px; padding: .45rem .75rem; color: var(--color-ds-text); text-decoration: none; border-radius: .55rem; font-size: .875rem; font-weight: 600; }
.studio-tab:hover, .studio-tab.is-current, .studio-tool-icon { background: var(--color-ds-primary-light); color: var(--color-ds-primary-accent); }
.studio-tab.is-current { box-shadow: inset 0 -2px var(--color-ds-primary-accent); }
.studio-home-grid { display: grid; gap: 1rem; }
.studio-tool { display: flex; flex-wrap: wrap; align-content: center; gap: .75rem; }
.studio-tool > div { flex: 1 1 9rem; }
.studio-tool-icon { display: grid; place-items: center; width: 44px; height: 44px; border-radius: .8rem; font-size: 1.25rem; }
.voice-icon { color: var(--color-ds-primary-accent); }
.flex-icon { color: var(--studio-text-success); }
.studio-tool-link { border: 1px solid var(--color-ds-border); }
.studio-convert-link { display: flex; width: fit-content; margin: 1rem auto 0; background: var(--color-ds-primary); color: white; }
.studio-convert-link:hover { background: var(--color-ds-primary-hover); color: white; }
.studio-steps { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 13rem), 1fr)); gap: .75rem; margin: 0; padding: 0; list-style: none; }
.studio-steps li { display: flex; gap: .65rem; padding: .75rem; background: var(--color-ds-surface); border-radius: .75rem; }
.studio-steps i { color: var(--color-ds-primary-accent); font-size: 1.2rem; }
@media (min-width: 1100px) {
  .studio-home-grid.has-converter:has(.studio-tool) { grid-template-columns: minmax(0, 3fr) minmax(0, 2fr); }
  .studio-converter { padding: 1.25rem; }
}
</style>
