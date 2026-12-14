import { unknownMrd } from './mrdActions.ts'
import type { MrdDocument, MrdField, MrdSource } from './mrdTypes.ts'
import { uxPrintVariables } from './mrdUxVariables.ts'
import { flexNativePrintVariables } from './laudosFlexNativeVariables.ts'
import { flexConversionInventory } from './flexConversionInventory.ts'

const text = (value: unknown) => typeof value === 'string' ? value.trim() : ''
const token = (value: unknown) => text(value).toUpperCase().replace(/^VR_/, '')
// Aliases de Agendamento e valores calculados pelo fluxo de impressão do LaudosUX.
const uxNative: MrdField[] = [
  {name:'VR_TITULO',label:'Título', group:'Impressão dinâmica'},
  {name:'VR_SUBTITULO',label:'Subtítulo', group:'Impressão dinâmica'},
  {name:'VR_PAGINAATUAL',label:'Página atual', group:'Impressão dinâmica'},
  {name:'VR_PAGINA',label:'Página', group:'Impressão dinâmica'},
  {name:'VR_NUMEROEXECUCAO',label:'Número da execução', group:'Agendamento'},
  {name:'VR_DATANASC',label:'Data de nascimento', group:'Paciente'},
  {name:'VR_SEXO',label:'Sexo', group:'Paciente'},
  {name:'VR_DATAEXAME',label:'Data do exame', group:'Exame'},
  {name:'VR_IDADEPACIENTE',label:'Idade na data do exame', group:'Paciente'},
  {name:'VR_CONVENIO',label:'Convênio', group:'Agendamento'},
  {name:'VR_MEDICOSOLICITANTE',label:'Médico solicitante', group:'Agendamento'},
  ...uxPrintVariables.map(([name,label,group]) => ({name,label,group})),
  {name:'VR_NUMEROEXAME', label:'Número do exame', group:'Exame'},
  {name:'VR_TEXTOLAUDO', label:'Texto do laudo', group:'Impressão'}
]
const flexNative = flexNativePrintVariables.map(name => ({name,label:name.slice(3),group:'Nativas do Flex'}))

function catalog(local: MrdField[], native: MrdField[], body: string) {
  const used = new Set([...body.matchAll(/<<\s*(VR_[\p{L}\d_]+)\s*>>/giu)].map(m => m[1]!.toUpperCase()))
  const fields = new Map<string,MrdField>()
  for (const field of local) {
    if (!fields.has(field.name)) fields.set(field.name,{...field,inBody:used.has(field.name)})
  }
  for (const field of native) {
    if (!fields.has(field.name)) fields.set(field.name,{...field,native:true,inBody:used.has(field.name)})
  }
  return [...fields.values()]
}

export function standaloneMrdSource(name: string, target: MrdSource['target'], doc: MrdDocument): MrdSource {
  const source: MrdSource = { name, target, fields: catalog([], target === 'ux' ? uxNative : flexNative, '') }
  const custom = unknownMrd(doc, source)
  for (const key of custom) source.fields.push({ name: key, label: key, group: 'Do impresso', unlinked:true })
  if (custom.length) source.warnings = ['As variáveis próprias do impresso precisam ser conferidas no modelo de origem.']
  return source
}

// Only template text is used. Never mount markup or forward field scripts.
function printText(html: string) {
  return html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi,'')
    .replace(/<br\s*\/?>|<\/(?:p|div)>/gi,'\n').replace(/(?<!<)<[a-z/][^<>]*>/gi,'')
    .replace(/&lt;|&#60;/gi,'<').replace(/&gt;|&#62;/gi,'>').replace(/&nbsp;/gi,' ')
    .replace(/&amp;/gi,'&').trim()
}

export function uxMrdSource(name: string, json: string, revision?: number|string): MrdSource {
  const root = JSON.parse(json)
  if (!Array.isArray(root?.camposScript)) throw new Error('A revisão não contém campos do modelo.')
  const rows: Record<string,unknown>[] = root.camposScript.filter((f:unknown)=>f && typeof f==='object')
  const groups = new Map(rows.filter(f=>f.tipo==='etiqueta').map((f,order)=>[token(f.nome),{title:text(f.descricao)||text(f.nome),order}]))
  const local: MrdField[] = []
  let body = ''
  for (const field of rows) {
    const key = token(field.nome)
    if (key==='LAUDODESCRITIVO') {
      body = printText(text(field.valorPadrao))
      continue
    }
    if (field.imprimir===false || field.imprimir===0 || field.imprimir==='0') continue
    if (!/^[\p{L}\d_]+$/u.test(key) || !/^(numero|textoCurto|textoLongo|texto|data|check|radio|combo|label)$/i.test(text(field.tipo))) continue
    const section=token(field.etiquetaPai)
    const group=groups.get(section)
    local.push({name:'VR_'+key,label:text(field.descricao)||key,unit:text(field.medida),
      section,sectionOrder:group?.order,group:group?.title || text(field.etiquetaPai) || 'Sem seção',measure:text(field.tipo).toLowerCase()==='numero'})
  }
  return {target:'ux',name,revision,body,fields:catalog(local,uxNative,body)}
}

export function flexMrdSource(name:string, bytes:Uint8Array): MrdSource {
  const {fields,guides,print} = flexConversionInventory(bytes)
  const warnings: string[] = []
  const body = print?.text ?? ''
  if (!print || !print.readable) warnings.push('TMODELO ausente ou ilegível. Confira o texto da impressão no Flex.')
  if (print?.rtf) warnings.push('A prévia usa o texto do TMODELO. A formatação RTF permanece na DLL.')
  const local: MrdField[] = []
  const destinations = new Map<string,string>()
  for (const field of fields) {
    const variable = field.variable.toUpperCase()
    const event = /^(?:VR_)?(?:MAIN|EVENTO_.*)$/.test(variable)
    if (event) warnings.push(variable+' pode alterar a impressão. Revise o destino no Flex.')
    for (const script of [...field.functions,field.click ?? '']) {
      for (const match of script.matchAll(/^\s*OBJ_FORM\s*\.\s*NomeDocumentoMRDInternoScript\s*=\s*"([^"\r\n]+)"[ \t]*(?:'.*)?$/gim)) {
        const destination = match[1]!.trim()
        if (destination) destinations.set(destination.toUpperCase(), destination)
      }
    }
    if (event || !/^VR_[\p{L}\d_]+$/u.test(variable) || ['BTN','GU','IM','OPC'].includes(field.type)) continue
    local.push({name:variable,label:field.title||variable.slice(3),unit:field.unit,
      group:guides.find(g=>g.id===field.guide)?.title.replaceAll('!!',' / ') || 'Modelo',
      measure:field.values.TVVARIAVEL==='T-REAL'})
  }
  if (destinations.size) warnings.push('Destinos MRD identificados no código: '+[...destinations.values()].join(', ')+'. Revise qual se aplica a cada guia.')
  return {name,target:'flex',body,warnings,destinations:[...destinations.values()],fields:catalog(local,flexNative,body)}
}
