<script setup lang="ts">
const props=defineProps<{items:{id:string;name:string;section:string}[]; instruction:string; selected?:string|null}>()
const emit=defineEmits<{choose:[id:string]; close:[]}>()
const dialog=ref<HTMLDialogElement|null>(null)
const normalize=(s:string)=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase()
const candidates=computed(()=>{
  const text=normalize(props.instruction)
  const named=props.items.filter(i=>i.name.trim() && text.includes(normalize(i.name)))
  if (named.length) return named
  if (/\b(esta|essa|desta|dessa) medida\b/.test(text) && props.selected) return props.items.filter(i=>i.id===props.selected)
  return props.items
})
onMounted(()=>{
  if(candidates.value.length===1) emit('choose',candidates.value[0]!.id)
  else dialog.value?.showModal()
})
onBeforeUnmount(()=>dialog.value?.close())
</script>
<template><Teleport to="body"><dialog ref="dialog" aria-labelledby="normality-target" class="m-auto max-h-[80vh] max-w-lg space-y-2 overflow-auto rounded-xl bg-ds-surface-elevated p-5 text-ds-text backdrop:bg-black/50" @cancel.prevent="emit('close')">
  <h2 id="normality-target" class="text-lg font-semibold">Qual medida deseja revisar?</h2><p>{{ instruction }}</p>
  <button v-for="i in candidates" :key="i.id" class="block w-full rounded border p-2 text-left" @click="emit('choose',i.id)">{{ i.name }} · {{ i.section }}</button><button @click="emit('close')">Cancelar</button>
</dialog></Teleport></template>
