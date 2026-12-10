import assert from 'node:assert/strict'
import test from 'node:test'
import {applyHtmlCommand, editStudioHtml, inspectStudioHtml, resolveHtmlName} from '../utils/studioHtmlDraft.ts'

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
