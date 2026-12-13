<script setup lang="ts">
import StudioMrdEntry from './MrdEntry.vue'
import { uxMrdSource } from '~/utils/mrdSources'
import { flexConversionInventory } from '~/utils/flexConversionInventory'
import type { VoiceSessionResponse } from '~/types/voice'

const props = defineProps<{ bytes: () => Uint8Array; filename: string; disabled?: boolean }>()
type Finding = {id:number|null; status:string; location:string; original:string; destination:string|null; effect:string; source?:string; optional?:boolean}
type Review = {findings: Finding[]; json?:string}
const api = useApi()
const auth = useAuthStore()
const store = useVoiceSessionStore()
const review = ref<Review>()
const busy = ref(false)
const error = ref('')
const inventory = shallowRef<ReturnType<typeof flexConversionInventory>>()
const excluded = ref<number[]>([])
const names = ref<Record<number,string>>({})
const links = ref<Record<string,number>>({})
const reference = ref('')
const target = ref<number>()
const importer = ref<{reviewFile: (file:File) => Promise<void>} | null>(null)
const stale = ref(false)
let sourceBytes: Uint8Array | undefined
const fileName = computed(() => (props.filename.replace(/\.[^.]+$/,'') || 'Modelo Flex') + '-modo-texto.json')
watch([names,links,excluded],()=>{ stale.value=true },{deep:true,flush:'sync'})
async function run(restart = false) {
  if (busy.value || props.disabled) return
  busy.value=true
  error.value=''
  try {
    if (restart) {
      sourceBytes=props.bytes()
      inventory.value=flexConversionInventory(sourceBytes)
      names.value={}
      excluded.value=[]
      links.value={}
    }
    if (!inventory.value) return
    review.value=await api.post<Review>('/api/studio/laudos-flex/conversao',{...inventory.value,names:names.value,links:links.value,exclude:excluded.value})
    stale.value=false
  } catch(e) { review.value=undefined; error.value=e instanceof Error ? e.message : 'Não foi possível revisar o modelo.' }
  finally { busy.value=false }
}
function link() {
  if (target.value != null && reference.value.trim()) links.value[reference.value.trim().toUpperCase()]=target.value
}
function jsonFile() {
  try {
    const current = props.bytes()
    if (!sourceBytes || current.length !== sourceBytes.length || current.some((byte,index) => byte !== sourceBytes![index])) {
      stale.value=true
      error.value='O modelo aberto mudou. Inicie uma nova conversão.'
    }
  } catch { return null }
  return !stale.value && review.value?.json ? new File([review.value.json],fileName.value,{type:'application/json'}) : null
}
function loadMrd() {
  if (!jsonFile() || !review.value?.json) throw new Error('Revalide a conversão antes de abrir o editor MRD.')
  return uxMrdSource(fileName.value, review.value.json)
}
async function download() {
  const file=jsonFile()
  if (!file) return
  const browser = window as Window & { showSaveFilePicker?: (options: {suggestedName:string; types: {accept: Record<string,string[]>}[]; excludeAcceptAllOption: boolean}) =>
    Promise<{name: string; createWritable: () => Promise<{write: (file:File) => Promise<void>; close: () => Promise<void>}>}> }
  if (window.isSecureContext && browser.showSaveFilePicker) {
    busy.value=true
    try {
      const handle=await browser.showSaveFilePicker({
        suggestedName:file.name,
        types:[{accept:{'application/json':['.json']}}],
        excludeAcceptAllOption:true
      })
      if (!handle.name.toLowerCase().endsWith('.json') || handle.name.toLowerCase() === props.filename.toLowerCase())
        throw new Error('Escolha um nome .json diferente do modelo Flex original.')
      const output=await handle.createWritable()
      await output.write(file)
      await output.close()
    } catch (cause) {
      if (!(cause instanceof DOMException && cause.name === 'AbortError'))
        error.value=cause instanceof Error ? cause.message : 'Não foi possível salvar o JSON.'
    } finally { busy.value=false }
    return
  }
  const url=URL.createObjectURL(file)
  const link=document.createElement('a')
  link.href=url
  link.download=file.name
  link.click()
  setTimeout(()=>URL.revokeObjectURL(url),1000)
}
async function openEditor() {
  const file=jsonFile()
  if (file) await importer.value?.reviewFile(file)
}
async function confirmed(result:{session?:VoiceSessionResponse}) {
  if (!result.session) return
  store.applySession(result.session)
  await navigateTo('/studio/voz')
}
</script>

<template>
  <div class="space-y-3" :class="{ 'basis-full': review }">
    <StudioDsButton variant="secondary" :disabled="disabled || busy" :loading="busy" @click="run(true)">Converter para Modo Texto</StudioDsButton>
    <p v-if="error" role="alert" class="text-ds-danger">{{ error }}</p>
    <section v-if="review" aria-label="Revisão da conversão Flex" class="space-y-3 rounded-xl border border-ds-divider bg-ds-surface-elevated p-4">
      <h2 class="font-semibold">Revisão da conversão</h2>
      <p v-if="!review.json" role="status">Resolva as pendências para liberar o JSON.</p>
      <ul class="max-h-96 space-y-2 overflow-auto">
        <li v-for="(finding,index) in review.findings" :key="index" class="rounded border border-ds-divider p-2">
          <strong>{{ finding.status }} · {{ finding.location }}</strong>
          <div>{{ finding.original }} <template v-if="finding.destination">→ {{ finding.destination }}</template></div>
          <div>{{ finding.effect }}</div>
          <label v-if="finding.optional && finding.id != null" class="block"><input v-model="excluded" type="checkbox" :disabled="busy" :value="finding.id" /> Retirar rótulo independente</label>
          <details v-if="finding.source"><summary>Trecho de origem</summary><pre class="whitespace-pre-wrap break-all">{{ finding.source }}</pre></details>
          <label v-if="finding.id != null && finding.destination && review.findings.findIndex(f=>f.id===finding.id && f.destination)===index" class="block">
            Nome de destino
            <input class="rounded border border-ds-divider bg-ds-surface px-2 py-1" :disabled="busy" :value="names[finding.id] ?? finding.destination"
              @change="names[finding.id]=($event.target as HTMLInputElement).value" />
          </label>
        </li>
      </ul>
      <form class="flex flex-wrap items-end gap-2" @submit.prevent="link">
        <label class="grid gap-1">Referência de origem<input v-model="reference" class="rounded border border-ds-divider bg-ds-surface px-2 py-1" /></label>
        <label class="grid gap-1">Campo de destino
          <select v-model="target" class="rounded border border-ds-divider bg-ds-surface px-2 py-1">
            <option v-for="field in inventory?.fields.filter(f=>f.variable)" :key="field.id" :value="field.id">{{ field.title }} ({{ field.variable }}, registro {{ field.id+1 }})</option>
          </select>
        </label>
        <StudioDsButton type="submit" variant="secondary" :disabled="busy || target==null || !reference.trim()">Vincular referência</StudioDsButton>
      </form>
      <ul v-if="Object.keys(links).length">
        <li v-for="(id,key) in links" :key="key">{{ key }} → registro {{ id+1 }}
          <button class="underline" type="button" :disabled="busy" @click="delete links[key]">Retirar vínculo</button>
        </li>
      </ul>
      <div class="flex flex-wrap gap-2">
        <StudioDsButton variant="secondary" :disabled="busy || disabled" @click="run()">Revalidar</StudioDsButton>
        <StudioDsButton :disabled="busy || disabled || stale || !review.json" @click="download">Baixar JSON</StudioDsButton>
        <StudioMrdEntry :disabled="busy || disabled || stale || !review.json" :load="loadMrd" />
        <StudioDsButton v-if="auth.can('studio', 'voz')" :disabled="busy || disabled || stale || !review.json" @click="openEditor">Abrir como novo trabalho</StudioDsButton>
        <StudioDsButton variant="ghost" :disabled="busy" @click="review=undefined">Fechar revisão</StudioDsButton>
      </div>
      <StudioJsonImport ref="importer" destination="conventional" :disabled="disabled || stale" hide-picker @confirmed="confirmed" />
    </section>
  </div>
</template>
