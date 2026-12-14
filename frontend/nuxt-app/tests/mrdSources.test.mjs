import test from 'node:test'
import assert from 'node:assert/strict'
import { encodeFlex } from '../utils/laudosFlex.ts'
import { flexMrdSource, uxMrdSource } from '../utils/mrdSources.ts'
import { suggestMeasures } from '../utils/mrdActions.ts'

test('MRD UX usa a revisão, medidas e marcadores do texto convertido sem scripts', () => {
  const source = uxMrdSource('Modelo',JSON.stringify({camposScript:[
    {tipo:'numero',nome:'VR_A',descricao:'Aorta',medida:'mm',etiquetaPai:'E',funcao:'privado'},
    {tipo:'numero',nome:'B',descricao:'Altura'},
    {tipo:'etiqueta',nome:'E',descricao:'Medidas'},
    {tipo:'botao',nome:'X'},
    {tipo:'textoLongo',nome:'LAUDODESCRITIVO',valorPadrao:'<p>&lt;&lt;VR_A&gt;&gt;</p><p><<VR_NOMEPACIENTE>></p><script>privado</script>'}
  ]}),12)
  assert.equal(source.target,'ux')
  assert.equal(source.revision,12)
  assert.equal(source.body,'<<VR_A>>\n<<VR_NOMEPACIENTE>>')
  assert.equal(source.fields[0].group,'Medidas')
  assert.equal(source.fields[0].unit,'mm')
  assert.ok(source.fields.some(f=>f.name==='VR_NOMEPACIENTE' && f.native && f.inBody))
  assert.ok(!source.fields.some(f=>['VR_X','VR_E','VR_ASSINATURA'].includes(f.name)))
  assert.deepEqual(suggestMeasures({pages:[]},source).map(f=>f.name),['VR_B'])
  assert.ok(!JSON.stringify(source).includes('privado'))
  assert.throws(()=>uxMrdSource('Modelo','{}'))
})

test('DLL preserva TMODELO, detecta MAIN e destinos literais sem executar eventos', () => {
  const bytes=encodeFlex([
    'TP:TX','VAR:VR_A','TIT:Aorta','TVVARIAVEL:T-REAL','MV:000120004800100','F-TP:#',
    'TP:GU','TXT:Medidas','F-TP:#',
    'TP:FC','VAR:VR_MAIN','TFUNCAO:#','%%?INI?%%','privado','%%?FIM?%%','F-TP:#',
    'TP:FC','VAR:VR_EVENTO_ATUALIZAR','TFUNCAO:#','%%?INI?%%',
    'OBJ_FORM.NomeDocumentoMRDInternoScript = ""',
    'OBJ_FORM.NomeDocumentoMRDInternoScript = "Modelo1"',
    "'OBJ_FORM.NomeDocumentoMRDInternoScript = \"Ignorado\"",
    'OBJ_FORM.NomeDocumentoMRDInternoScript = "Modelo2"',
    '%%?FIM?%%','F-TP:#','TP:IM','TMODELO:#','%%?INI?%%',
    '{\\rtf1 <<VR_A>>\\par <<VR_ASSINATURA>>}','%%?FIM?%%',''
  ].join('\r\n'))
  const original = bytes.slice()
  const source=flexMrdSource('Modelo.dll',bytes)
  assert.equal(source.target,'flex')
  assert.deepEqual(source.destinations,['Modelo1','Modelo2'])
  assert.match(source.warnings.join(' '),/VR_MAIN.*EVENTO_ATUALIZAR/)
  assert.ok(source.fields.some(f=>f.measure && f.name==='VR_A' && f.inBody))
  assert.ok(source.fields.some(f=>f.name==='VR_ASSINATURA' && f.native && f.inBody))
  assert.ok(!JSON.stringify(source).includes('privado'))
  assert.deepEqual(bytes,original)
})

test('Associação independente inclui campos imprimíveis e preserva variáveis do sistema',async()=>{
  const {printableCatalog}=await import('../utils/mrdRelative.ts')
  const {standaloneMrdSource}=await import('../utils/mrdSources.ts')
  const source=standaloneMrdSource('Impresso','ux',{pages:[{elements:[{text:'<<VR_C0>>'}]}]})
  const camposScript=['textoCurto','textoLongo','texto','check','combo','data','radio','label','numero'].map((tipo,i)=>({
    tipo,nome:'C'+i,etiquetaPai:'SEC',funcao:'script privado',valorPadrao:'valor privado'
  }))
  camposScript.push({tipo:'etiqueta',nome:'SEC',descricao:'Resultados'},{tipo:'numero',nome:'TITULO'},
    {tipo:'botao',nome:'ACAO'},{tipo:'texto',nome:'OMITIR',imprimir:false})
  const fields=await printableCatalog(new File([JSON.stringify({camposScript})],'modelo.json'),source)
  const local=fields.filter(f=>!f.native)
  assert.equal(local.length,9)
  assert.equal(local.filter(f=>f.measure).length,1)
  assert.ok(local.every(f=>f.group==='Resultados' && !f.unlinked))
  assert.equal(fields.filter(f=>f.name==='VR_TITULO').length,1)
  assert.ok(fields.find(f=>f.name==='VR_TITULO').native)
  assert.doesNotMatch(JSON.stringify(fields),/privado|VR_OMITIR|VR_ACAO/)
})
