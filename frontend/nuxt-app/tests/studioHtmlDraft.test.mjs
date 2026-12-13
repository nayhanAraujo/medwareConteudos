import assert from 'node:assert/strict'
import test from 'node:test'
import {applyHtmlCommand, editStudioHtml, inspectStudioHtml, resolveHtmlName, studioHtmlPlacementTargets, studioHtmlPreview, validateStudioHtml, canDownloadLegacyHtml, newStudioHtmlErrors} from '../utils/studioHtmlDraft.ts'

const row = '<div><span for="VR_AO">Aorta</span><input id="VR_AO"><select id="espelho"></select></div>'
const left = '<div id="CollapseAorta" ats="imprimir" indexImpressao="1" percent="100"><div class="tituloSessao">Aorta</div>' + row + '</div>'
const right = '<div id="CollapseDados" ats="imprimir" indexImpressao="2" percent="1"><div class="tituloSessao">Dados</div></div>'
const initializer = '<script>function iniciarFuncoes(){} iniciarFuncoes();</script>'
const html = '<style></style>\r\n<div id="containerHtml"><div>' + left + '</div><div>' + right + '</div></div>\r\n' + initializer
const draft = {id:'draft',owner:1,revision:0,source:html,original:html,past:[],future:[],history:[]}

test('move o bloco integral preservando espelho, script, CRLF e atributos de impressão', () => {
 const actual = editStudioHtml(html,{type:'move-field',id:'VR_AO',section:'CollapseDados'})
 assert.equal(actual, html.replace(row,'').replace(right,right.slice(0,-6)+row+'</div>'))
 const reordered = editStudioHtml(html,{type:'move-section',id:'CollapseDados',before:'CollapseAorta'})
 assert.match(reordered,/CollapseDados" ats="imprimir" indexImpressao="2" percent="1"/)
 assert.ok(reordered.indexOf('CollapseDados') < reordered.indexOf('CollapseAorta'))
})

test('novo campo tem os vínculos exigidos, e HTML legado ambíguo rejeita alterações visuais', () => {
 const operation = {type:'add-field',section:'CollapseAorta',id:'VR_PESO_KG',label:'Peso & massa',unit:'kg'}
 const actual = editStudioHtml(html,operation)
 assert.ok(actual.includes('for="VR_PESO_KG">Peso &amp; massa'))
 assert.ok(actual.includes('id="VR_PESO_KG_NORMALIDADE"'))
 assert.ok(actual.includes('id="VR_PESO_KG_COMENTARIONORMALIDADE"'))
 assert.throws(()=>editStudioHtml(actual,operation),/já presente/)
 const two = html.replace(row,row.replace('</div>','<input id="VR_X"></div>'))
 assert.throws(()=>editStudioHtml(two,{type:'remove-field',id:'VR_AO'}),/ambíguo/)
 const added = editStudioHtml(html,{type:'add-section',beside:'CollapseDados',id:'CollapseExtra',label:'Extra'})
 assert.match(added,/CollapseExtra" ats="imprimir" percent="1" indexImpressao="3"/)
})

test('as posições permitem inserir no início, entre linhas, no fim e em seção vazia', () => {
 const secondRow = '<div><span for="VR_AE">Átrio</span><input id="VR_AE"></div>'
 const source = html.replace(row, row + secondRow)
 const [start, middle, end, empty] = studioHtmlPlacementTargets(inspectStudioHtml(source))
 assert.equal(start.atStart, true)
 assert.equal(middle.before, 'VR_AE')
 assert.equal(end.label, 'Fim da seção')
 assert.equal(empty.label, 'Inserir na seção vazia')
 const add = { type: 'add-field', id: 'VR_PESO', label: 'Peso', unit: 'kg' }
 const placements = [start, middle, end, empty].map(target => {
   const updated = editStudioHtml(source, { ...add, ...target })
   const group = inspectStudioHtml(updated).sections.find(group => group.id === target.section)
   assert.equal(group.fields.find(field => field.id === add.id).unit, 'kg')
   return group.fields.map(field => field.id)
 })
 assert.deepEqual(placements, [
   ['VR_PESO', 'VR_AO', 'VR_AE'], ['VR_AO', 'VR_PESO', 'VR_AE'], ['VR_AO', 'VR_AE', 'VR_PESO'], ['VR_PESO']
 ])
 assert.throws(() => editStudioHtml(source, { ...add, ...middle, section: empty.section }), /outra seção/)
 const move = { ...start, type: 'move-field', id: 'VR_AE', commandId: 'move', baseRevision: 0 }
 const moved = applyHtmlCommand({ ...draft, source, original: source }, move)
 assert.equal(moved.source, source.replace(row + secondRow, secondRow + row))
 assert.equal(applyHtmlCommand(moved, { type: 'undo', commandId: 'undo', baseRevision: 1 }).source, source)
 assert.equal(canDownloadLegacyHtml(moved, ['erro legado'], ['erro legado']), true)
})

test('analisa referências, bloqueia scripts dinâmicos e diferencia ambiguidades de nomes', () => {
 const remove = {type:'remove-field',id:'VR_AO'}
 assert.equal(editStudioHtml(html,remove),html.replace(row,''))
 assert.throws(()=>editStudioHtml(html.replace('iniciarFuncoes();','iniciarFuncoes(); document.getElementById("VR_AO");'),remove),/referência externa/)
 assert.throws(()=>editStudioHtml(html.replace('iniciarFuncoes();','iniciarFuncoes(); document.querySelector(prefixo + sufixo);'),remove),/relação não pode/)
 assert.throws(()=>editStudioHtml(html.replace('<style></style>','<style>[for="VR_AO"] { color: red }</style>'),remove),/referência externa/)
 const candidates = inspectStudioHtml(html).sections
 assert.equal(resolveHtmlName('Áorta',candidates).id,'CollapseAorta')
 assert.throws(()=>resolveHtmlName('Aorta',[...candidates,{id:'OUTRO',name:'Aorta'}]),/ambíguo/)
})

test('comandos deduplicados, conflito de revisão, desfazer e refazer', () => {
 const op = {type:'move-field',id:'VR_AO',section:'CollapseDados',commandId:'one',baseRevision:0}
 const edited = applyHtmlCommand(draft,op)
 assert.equal(applyHtmlCommand(edited,op),edited)
 assert.throws(()=>applyHtmlCommand(edited,{...op,section:'CollapseAorta'}),/já usado/)
 assert.throws(()=>applyHtmlCommand(edited,{...op,commandId:'stale'}),/revisão mudou/)
 const undone = applyHtmlCommand(edited,{type:'undo',commandId:'two',baseRevision:1})
 assert.deepEqual(new TextEncoder().encode(undone.source),new TextEncoder().encode(html))
 assert.equal(applyHtmlCommand(undone,{type:'redo',commandId:'three',baseRevision:2}).source,edited.source)
})

test('renomeia o texto do título sem apagar o ícone, a marcação ou o BOM', () => {
 const original = '\uFEFF' + html.replace('>Aorta</div>', '><i class="icon"></i><span class="tituloSessaoTexto">&nbsp;Aorta</span></div>')
 const result = editStudioHtml(original,{type:'rename-section',id:'CollapseAorta',label:'Aorta & raízes'})
 assert.equal(result, original.replace('&nbsp;Aorta</span>','&nbsp;Aorta &amp; raízes</span>'))
 const bytes = new TextEncoder().encode(original)
 assert.deepEqual(new TextEncoder().encode(new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes)),bytes)
})

test('aceita o título Collapse legado e só atualiza data-parent da seção de origem', () => {
 const indexed = row.replace('<input id="VR_AO">','<input id="VR_AO" disabled data-parent = "#CollapseAorta">')
   .replace('<select id="espelho">','<select id="espelho" data-parent="CollapseOutra">')
 const legacy = html.replace('class="tituloSessao">Aorta','class="CollapseAorta">Câmaras esquerdas')
   .replace('class="tituloSessao">Dados','class="CollapseDados">Relações').replace('id="CollapseDados"', 'id="CollapseDados2"').replace(row,indexed)
 const view = inspectStudioHtml(legacy)
 assert.equal(view.sections[0].fields[0].readOnly,true)
 assert.equal(view.sections[1].name,'Relações')
 const output = editStudioHtml(legacy,{type:'move-field',id:'VR_AO',section:'CollapseDados2'})
 assert.equal(output,legacy.replace(indexed,'').replace('>Relações</div>','>Relações</div>'+indexed.replace('#CollapseAorta','#CollapseDados2')))
})

test('prévia mantém CSS, SVG e alvos de seleção, isolando navegação e conteúdo ativo', () => {
 const decorated = html.replace('<style></style>','<style>.collapse{color:gray}</style>')
   .replace('id="CollapseAorta"', 'class="collapse" id="CollapseAorta" data-studio-preview-key="99"')
   .replace('<input id="VR_AO">', '<input id="VR_AO" oninput="executar()" src="https://site.test">')
   .replace('<select id="espelho">','<svg viewBox="0 0 10 10"><path d="M1 1"></path></svg><a href="https://site.test">link</a><select id="espelho">')
 const result = studioHtmlPreview(decorated,inspectStudioHtml(decorated))
 assert.match(result.html,/default-src 'none'/)
 assert.match(result.html,/\.collapse\{color:gray\}/)
 assert.match(result.html,/class="collapse show"/)
 assert.match(result.html,/<svg viewBox="0 0 10 10"><path d="M1 1">/)
 assert.doesNotMatch(result.html,/<script|oninput=|site\.test|key="99"/)
 assert.ok(result.targets.some(item=>item.section==='CollapseAorta' && item.field==='VR_AO'))
 assert.ok(decorated.includes('oninput="executar()"'))
})

test('validação usa o código recebido e distingue diagnóstico, rede, vazio e retorno inválido', async () => {
 const unsaved = '<style></style><div id="containerHtml"></div>'
 assert.deepEqual(await validateStudioHtml(unsaved,async source=>{
   assert.equal(source,unsaved)
   return {isValid:false,errors:['Falta script'],warnings:['Modelo legado']}
 }),{isValid:false,errors:['Falta script'],warnings:['Modelo legado']})
 assert.equal((await validateStudioHtml(html,async()=>({isValid:true,errors:[],warnings:[]}))).isValid,true)
 await assert.rejects(validateStudioHtml('  ',async()=>assert.fail('Não chama API')),/está vazio/)
 await assert.rejects(validateStudioHtml(html,async()=>null),/resultado.*inválido/)
 await assert.rejects(validateStudioHtml(html,async()=>{throw new Error('Falha de rede')}),/Falha de rede/)
})

test('resolve o artigo ditado sem confundir anel aórtico com o índice', () => {
 const items = [{ id:'VR_ANELAORTICO', name:'Anel aórtico' },{ id:'VR_ANELAORTICO_INDEX',name:'Anel aórtico Indexado' }]
 assert.equal(resolveHtmlName('o anel aortico',items).id,items[0].id)
 assert.equal(resolveHtmlName('o anel aortico indexado',items).id,items[1].id)
 const exact = {id:'EXACT',name:'O Anel Aórtico'}
 assert.equal(resolveHtmlName('o anel aortico',[...items,exact]).id,exact.id)
 assert.throws(()=>resolveHtmlName('o anel aortico',[...items,{id:'OUTRO',name:'Anel Aórtico'}]),/ambíguo/)
})

test('libera somente a cópia legada reproduzível e sem diagnósticos novos', () => {
 const command = {type:'move-field',id:'VR_AO',section:'CollapseDados',commandId:'move',baseRevision:0}
 const moved = applyHtmlCommand(draft,command)
 assert.ok(canDownloadLegacyHtml(moved,['legado'],['legado']))
 assert.ok(!canDownloadLegacyHtml(moved,['legado'],['legado','novo']))
 assert.ok(!canDownloadLegacyHtml(moved,['legado'],['legado','legado']))
 assert.ok(!canDownloadLegacyHtml({...moved,source:moved.source+' '},['legado'],['legado']))
 const code = applyHtmlCommand(draft,{type:'source',source:moved.source,commandId:'source',baseRevision:0})
 assert.ok(!canDownloadLegacyHtml(code,['legado'],['legado']))
 const undo = applyHtmlCommand(moved,{type:'undo',commandId:'undo',baseRevision:1})
 const redo = applyHtmlCommand(undo,{type:'redo',commandId:'redo',baseRevision:2})
 assert.ok(canDownloadLegacyHtml(redo,['legado'],['legado']))
 assert.deepEqual(newStudioHtmlErrors(['mesmo','mesmo'],['mesmo','outro']),['outro'])
})
