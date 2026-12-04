<template>
  <details class="rounded-lg border border-gray-200 p-3" @toggle="abrir">
    <summary class="cursor-pointer font-medium">Administrar conectores e acessos</summary>
    <div class="mt-3 space-y-3">
      <DsAlert v-if="erro" variant="error">{{ erro }}</DsAlert>
      <label class="grid max-w-lg gap-1 text-sm font-medium">
        Cliente
        <select v-model.number="cliente" :disabled="busy" class="rounded-lg border p-2" @change="atualizar">
          <option :value="0">Selecione um cliente</option>
          <option v-for="item in clientes" :key="item.id" :value="item.id">{{ item.nome }}</option>
        </select>
      </label>
      <template v-if="cliente">
        <div class="flex flex-wrap items-end gap-2">
          <DsInput v-model="nome" label="Nome do conector" :maxlength="100" />
          <DsButton :disabled="busy || !nome.trim()" @click="cadastrar">Cadastrar conector</DsButton>
        </div>
        <div v-if="codigo" class="rounded-lg border p-3" role="status">
          <label class="grid gap-1 text-sm font-medium">
            Código de ativação (15 minutos)
            <input :value="codigo" readonly class="rounded border p-2 font-mono" @focus="selecionarCodigo">
          </label>
        </div>
        <ul class="space-y-2">
          <li v-for="fonte in fontesCliente" :key="fonte.id" class="flex flex-wrap items-center justify-between gap-2">
            <span class="text-sm">{{ fonte.nome }} · {{ status(fonte) }}</span>
            <div v-if="fonte.ativo" class="flex gap-2">
              <DsButton v-if="!fonte.ativado" variant="secondary" size="sm" :disabled="busy" @click="renovar(fonte.id)">Novo código</DsButton>
              <DsButton variant="secondary" size="sm" :disabled="busy" @click="revogar(fonte)">Revogar</DsButton>
            </div>
          </li>
        </ul>
        <div class="flex flex-wrap items-end gap-2">
          <label class="grid gap-1 text-sm font-medium">
            Usuário autorizado
            <select v-model.number="usuario" :disabled="busy" class="rounded-lg border p-2">
              <option :value="0">Selecione um usuário</option>
              <option v-for="item in usuariosDisponiveis" :key="item.id" :value="item.id">{{ item.nome }}</option>
            </select>
          </label>
          <DsButton :disabled="busy || !usuario" variant="secondary" @click="vincular(usuario, true)">Autorizar</DsButton>
        </div>
        <ul class="space-y-2">
          <li v-for="item in vinculos" :key="item.usuario" class="flex flex-wrap items-center gap-2 text-sm">
            {{ item.nome }}
            <DsButton variant="secondary" size="sm" :disabled="busy" @click="vincular(item.usuario, false)">Remover acesso</DsButton>
          </li>
        </ul>
      </template>
    </div>
  </details>
</template>

<script setup lang="ts">
interface Opcao { id: number; nome: string }
interface Fonte extends Opcao { cliente: number; ativo: number; ativado: number; ultimoContato?: string | null }
interface Vinculo { cliente: number; usuario: number; nome: string }
interface Acessos { clientes: Opcao[]; usuarios: Opcao[]; vinculos: Vinculo[] }
interface Envelope<T> { data: T }

const emit = defineEmits<{ alterado: [] }>()
const api = useApi()
const base = '/api/web/exportar-banco/conector/admin'
const cliente = ref(0)
const usuario = ref(0)
const nome = ref('')
const codigo = ref('')
const erro = ref('')
const busy = ref(false)
const clientes = ref<Opcao[]>([])
const usuarios = ref<Opcao[]>([])
const fontes = ref<Fonte[]>([])
const vinculos = ref<Vinculo[]>([])
const fontesCliente = computed(() => fontes.value.filter(fonte => fonte.cliente === cliente.value))
const usuariosDisponiveis = computed(() => usuarios.value.filter(item => !vinculos.value.some(vinculo => vinculo.usuario === item.id)))

function status(fonte: Fonte) {
  if (!fonte.ativo) return 'revogado'
  if (!fonte.ativado) return 'aguardando ativação'
  if (!fonte.ultimoContato) return 'aguardando primeiro contato'
  const utc = fonte.ultimoContato.endsWith('Z') ? fonte.ultimoContato : fonte.ultimoContato + 'Z'
  return 'último contato ' + new Date(utc).toLocaleString('pt-BR')
}

function selecionarCodigo(event: FocusEvent) {
  (event.target as HTMLInputElement).select()
}

async function carregar() {
  const [acessos, conectores] = await Promise.all([
    api.get<Envelope<Acessos>>(base + '/acessos?cliente=' + cliente.value),
    api.get<Envelope<Fonte[]>>(base + '/fontes')
  ])
  clientes.value = acessos.data.clientes
  usuarios.value = acessos.data.usuarios
  vinculos.value = acessos.data.vinculos
  fontes.value = conectores.data
}

async function executar(acao: () => Promise<void>, alterou = false) {
  busy.value = true
  erro.value = ''
  try {
    await acao()
    await carregar()
    if (alterou) emit('alterado')
  } catch (caught) {
    erro.value = caught instanceof Error ? caught.message : 'Não foi possível atualizar os conectores.'
  } finally {
    busy.value = false
  }
}

function abrir(event: Event) {
  if ((event.target as HTMLDetailsElement).open && !busy.value) void executar(async () => {})
  else codigo.value = ''
}

function atualizar() {
  codigo.value = ''
  usuario.value = 0
  void executar(async () => {})
}

function cadastrar() {
  void executar(async () => {
    const { data } = await api.post<Envelope<{ codigo: string }>>(base + '/fontes', { cliente: cliente.value, nome: nome.value })
    codigo.value = data.codigo
    nome.value = ''
  }, true)
}

function renovar(id: number) {
  void executar(async () => {
    const { data } = await api.post<Envelope<{ codigo: string }>>(base + '/fontes/' + id + '/ativacao')
    codigo.value = data.codigo
  })
}

function revogar(fonte: Fonte) {
  if (!window.confirm('Revogar o conector ' + fonte.nome + ' e cancelar seus pedidos em andamento?')) return
  void executar(async () => {
    await api.del(base + '/fontes/' + fonte.id)
    codigo.value = ''
  }, true)
}

function vincular(id: number, ativo: boolean) {
  void executar(async () => {
    const path = base + '/clientes/' + cliente.value + '/usuarios/' + id
    if (ativo) await api.put(path)
    else await api.del(path)
    usuario.value = 0
  }, true)
}
</script>
