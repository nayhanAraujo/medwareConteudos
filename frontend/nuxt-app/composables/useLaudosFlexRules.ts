export interface LaudosFlexRule {
  id: string
  versao: number
  titulo: string
  fontes: string[]
  dependencias: string[]
  efeitos: string[]
  codigo: string
  homologacao: string
  aplicacao: string
}

export function useLaudosFlexRules() {
  const api = useApi()
  const rules = shallowRef<LaudosFlexRule[]>([])
  let request: Promise<LaudosFlexRule[]> | undefined

  async function loadRules() {
    if (rules.value.length) return rules.value
    request ??= api.get<LaudosFlexRule[]>('/api/studio/laudos-flex/regras')
      .then(list => (rules.value = list))
      .finally(() => { request = undefined })
    return request
  }

  return { rules, loadRules }
}
