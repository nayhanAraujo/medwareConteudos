<script setup lang="ts">
import type { FlexFont } from '~/utils/laudosFlexVisual'
const props = defineProps<{ initial: FlexFont, apply: (font: FlexFont) => boolean }>()
const emit = defineEmits<{ close: [] }>()
const dialog = ref<HTMLDialogElement>()
const family = ref(props.initial.fontFamily)
const size = ref(String(props.initial.fontSizePoints).replace('.', ','))
const style = ref(props.initial.bold ? props.initial.italic ? 'bold-italic' : 'bold' : props.initial.italic ? 'italic' : 'regular')
const families = ref(['Arial', 'Calibri', 'Cambria', 'Courier New', 'Georgia', 'Segoe UI', 'Tahoma', 'Times New Roman', 'Verdana'])
const error = ref('')
const pointSize = computed(() => /^\d+(?:[,.]\d+)?$/.test(size.value.trim()) ? Number(size.value.replace(',', '.')) : NaN)
const bold = computed(() => style.value.includes('bold'))
const italic = computed(() => style.value.includes('italic'))
const sampleStyle = computed(() => ({
  fontFamily: `"${family.value.replace(/["\\\r\n]/g, '')}", sans-serif`,
  fontSize: `${Number.isFinite(pointSize.value) ? Math.min(36, pointSize.value) : 9}pt`,
  fontWeight: bold.value ? 'bold' : 'normal',
  fontStyle: italic.value ? 'italic' : 'normal'
}))

onMounted(() => dialog.value?.showModal())

async function localFonts() {
  const browser = window as Window & { queryLocalFonts?: () => Promise<{ family: string }[]> }
  if (!browser.queryLocalFonts) {
    error.value = 'A consulta de fontes instaladas está indisponível neste navegador ou endereço.'
    return
  }
  try {
    const found = await browser.queryLocalFonts()
    families.value = [...new Set([...families.value, ...found.map(item => item.family)])].sort()
    error.value = ''
  } catch {
    error.value = 'Não foi possível consultar as fontes instaladas. Digite ou escolha uma família da lista.'
  }
}

function submit() {
  if (!family.value.trim() || !Number.isFinite(pointSize.value) || pointSize.value < 1 || pointSize.value > 144) {
    error.value = 'Informe uma família e um tamanho entre 1 e 144 pontos.'
    return
  }
  if (props.apply({ fontFamily: family.value.trim(), fontSizePoints: pointSize.value, bold: bold.value, italic: italic.value })) dialog.value?.close()
  else error.value = 'A fonte contém um valor incompatível com o modelo.'
}
</script>

<template>
  <dialog ref="dialog" class="font-modal" aria-labelledby="flex-font-title" @close="emit('close')">
    <form @submit.prevent="submit">
      <h2 id="flex-font-title" class="mb-4 font-semibold">Fonte do campo</h2>
      <label>Família<input v-model="family" list="flex-fonts" autofocus></label>
      <datalist id="flex-fonts"><option v-for="name in families" :key="name" :value="name" /></datalist>
      <div class="font-fields">
        <label>Tamanho (pt)<input v-model="size" inputmode="decimal"></label>
        <label>Estilo
          <select v-model="style">
            <option value="regular">Regular</option>
            <option value="bold">Negrito</option>
            <option value="italic">Itálico</option>
            <option value="bold-italic">Negrito e itálico</option>
          </select>
        </label>
      </div>
      <p class="sample" :style="sampleStyle">Amostra de texto 123</p>
      <StudioDsButton variant="secondary" @click="localFonts">Consultar fontes instaladas</StudioDsButton>
      <p v-if="error" role="alert" class="mt-2 text-ds-danger">{{ error }}</p>
      <div class="font-actions">
        <StudioDsButton variant="ghost" @click="dialog?.close()">Cancelar</StudioDsButton>
        <StudioDsButton type="submit">Aplicar fonte</StudioDsButton>
      </div>
    </form>
  </dialog>
</template>

<style scoped>
.font-modal { margin: auto; width: min(29rem, calc(100vw - 2rem)); max-height: calc(100dvh - 2rem); overflow: auto; padding: 1.15rem; border: 1px solid var(--ds-divider, #87929c); border-radius: .65rem; background: var(--ds-surface, Canvas); color: var(--ds-text, CanvasText); }
.font-modal::backdrop { background: #0008; }
.font-modal label { display: grid; gap: .3rem; }
.font-modal :is(input, select) { min-width: 0; width: 100%; padding: .4rem; border: 1px solid var(--ds-divider, #87929c); border-radius: .35rem; color: inherit; background: var(--ds-surface, Canvas); }
.font-fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .6rem; margin-top: .6rem; }
.sample { margin: .8rem 0; padding: .8rem; border: 1px solid var(--ds-divider, #87929c); overflow-wrap: anywhere; }
.font-actions { display: flex; flex-wrap: wrap; justify-content: end; gap: .5rem; margin-top: .8rem; }
</style>
