<script setup lang="ts">
import { isNormalityInstruction } from '~/utils/studioNormality'
import type {StudioDraft} from '~/types/studioDraft'
const props=defineProps<{confirmPositions?:()=>void;draft:StudioDraft;normalities?:boolean;disabled?:boolean;selection?:{revision:number;sectionId:string|null;itemId:string|null}}>()
const emit=defineEmits<{normality:[text:string];updated:[draft:StudioDraft,applied:boolean];blocked:[block:any];active:[active:boolean];editing:[];choice:[prompt:any]}>()
const api=useApi()
const {transcribeAudio}=useVoiceApi()
const {isSupported,isListening,transcript,start,stop,error:speechError}=useSpeechRecognition()
const busy=ref(false),applying=ref(false),error=ref(''),message=ref('')
const attempt=ref<{commandId:string;expectedRevision:number;transcript:string;selection?:typeof props.selection}|null>(null)
watch([busy,isListening,attempt],()=>emit('active',busy.value||isListening.value||!!attempt.value))
async function apply(){
  if(props.disabled||busy.value||isListening.value||!transcript.value.trim()&&!attempt.value)return
  if (!attempt.value && isStudioPositionCommand(transcript.value)) { transcript.value=''; props.confirmPositions?.(); return }
  if(props.normalities && !attempt.value && isNormalityInstruction(transcript.value)){emit('normality', transcript.value.trim());stop();return}
  stop();busy.value=true;applying.value=true;error.value=''
  attempt.value??={commandId:crypto.randomUUID(),expectedRevision:props.draft.revision,transcript:transcript.value.trim(),selection:props.selection && {...props.selection}}
  try{emit('updated',await api.post<StudioDraft>(`/api/voice/rascunhos/${props.draft.id}/utterance`,attempt.value),true);attempt.value=null;transcript.value='';message.value=''}
  catch(e){const failure = e as {code?:string;details?:unknown;status?:number}
    if(failure.code==='measure_choice_required' && failure.details){attempt.value=null;emit('choice',failure.details)}
    else if(failure.code==='measure_in_use'){emit('blocked',failure.details);attempt.value=null;message.value='A estrutura foi mantida.'}
    else {if([400,404,409].includes(failure.status ?? 0))attempt.value=null;error.value=e instanceof Error?e.message:'Não foi possível aplicar a fala.'}}
  finally{applying.value=false;busy.value=false}
}
async function discard(){if(busy.value)return;busy.value=true;try{emit('updated',await api.get<StudioDraft>(`/api/voice/rascunhos/${props.draft.id}`),false);attempt.value=null;error.value='';message.value='Estado atual conferido. Você pode gravar novamente.'}catch(e){error.value=e instanceof Error?e.message:'Falha ao conferir o modelo.'}finally{busy.value=false}}
async function upload(e:Event){const input=e.target as HTMLInputElement,file=input.files?.[0];input.value='';if(!file||busy.value||attempt.value)return;busy.value=true;try{transcript.value=await transcribeAudio(file,file.name)}catch(e){error.value=e instanceof Error?e.message:'Não foi possível transcrever.'}finally{busy.value=false}}
onBeforeUnmount(()=>{stop();emit('active',false)})
defineExpose({stop,hasPending:computed(()=>!!attempt.value||busy.value)})
</script>
<template>
  <StudioDsCard title="Assistente de voz">
    <StudioVoiceStepControls hands-free v-model="transcript" :supported="isSupported" :listening="isListening" :busy="busy" :applying="applying"
      :disabled="disabled" :pending="!!attempt" @speak="emit('editing'); start()" @stop="stop" @apply="apply"
      @update:model-value="emit('editing')" />
    <button v-if="attempt" class="mt-2 rounded border border-ds-divider p-2" :disabled="busy" @click="discard">Conferir estado e gravar novamente</button>
    <details class="my-3 text-sm"><summary>Opções de entrada</summary><label class="mt-2 block">Enviar áudio <input type="file" accept="audio/*" :disabled="disabled||busy||isListening||!!attempt" @change="upload"></label></details>
    <p v-if="error||speechError" role="alert" class="my-2 text-ds-danger">{{ error||speechError }}</p><p v-if="message" role="status" class="my-2 text-sm">{{ message }}</p>
    <p class="mt-2 text-xs">Para remover medidas, use o botão Remover no modelo.</p>
  </StudioDsCard>
</template>
