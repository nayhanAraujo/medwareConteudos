// Run from nuxt-app with PLAYWRIGHT_MODULE pointing to a local Playwright installation.
import { createServer } from 'vite'
import vue from '@vitejs/plugin-vue'
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { readMrd } from '../utils/mrdCodec.ts'
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright')
const server = await createServer({
  configFile:false, resolve:{alias:{'~':process.cwd()}}, plugins:[vue()],optimizeDeps:{include:['vue','vue-router','sweetalert2']},
  server:{host:'127.0.0.1',port:0,open:false},appType:'custom'
})
server.middlewares.use('/test',async (_,res)=>{
  res.setHeader('content-type','text/html; charset=utf-8')
  res.end(await server.transformIndexHtml("/test.html",`<!doctype html><meta name="viewport" content="width=device-width"><div id="app"></div>
  <script type="module">
  import {createApp,h} from 'vue'
  import { createRouter, createWebHashHistory, RouterView } from 'vue-router'
  import {openStandaloneMrd} from '/utils/openStandaloneMrd.ts'
  import Chat from '/components/studio/StudioChat.vue'
  const chatProps={title:'Teste',revision:1,fields:[{id:'a',name:'Átrio',section:'A',summary:'Sem normalidade',unit:'mm'}],
    execute:async cmd=>window.applied=cmd,
    archive:{load:async()=>({version:'1',threads:JSON.parse(sessionStorage.getItem('threads')||'[]')}),
      save:async(version,threads)=>{sessionStorage.setItem('threads',JSON.stringify(threads));return {version}}}}
  import Editor from '/components/studio/StudioMrdEditor.vue'
  import Standalone from '/components/studio/StandaloneMrd.vue'
  import '/assets/css/studio.css'
  const source={target:location.search.slice(1),name:'Exame',fields:[{name:'VR_AO',label:'Aorta',unit:'mm',measure:true},{name:'VR_MEDICO',label:'Médico'}]}
  const linked=location.search==='?linked'?await openStandaloneMrd(new File([Uint8Array.from(atob(window.fixture),x=>x.charCodeAt(0))],'teste.json')):null
  if(linked) linked.source.revision=5
  const router=createRouter({history:createWebHashHistory(),routes:[{path:'/',component:{render:()=>linked?h(Editor,{source:linked.source,initialDocument:linked.document}):location.search==='?chat'?h(Chat,chatProps):location.search==='?standalone'?h(Standalone):h(Editor,{source})}}]})
  const app=createApp({render:()=>h(RouterView)})
  if(linked) app.provide('studioLinkedMove',(text,revision)=>({summary:'Modelo · '+text,apply:async action=>window.calls.push([action,revision])}))
  app.provide('mrdProposal',async request=>{
    window.lastRequest=request
    if(request.instruction==='Revise os vínculos do impresso') throw Error('IA indisponível no teste')
    return {model:'composer-2.5',summary:'Adicionar médico',operations:[{action:'insert',page:-100,value:'<<VR_MEDICO>>'}]}
  })
  app.use(router)
  router.isReady().then(()=>app.mount('#app'))
  </script>`))
})
await server.listen()
const browser=await chromium.launch({channel:'chrome',headless:true})
try {
  const chat=await browser.newPage()
  chat.setDefaultTimeout(5000)
  chat.on('pageerror',e=>console.error(e.message))
  await chat.addInitScript(()=>{
    window.SpeechRecognition=class {
      start(){window.dictate=text=>this.onresult({results:[[{transcript:text}]]})}
      stop(){this.onend?.()}
      abort(){}
    }
  })
  await chat.goto(server.resolvedUrls.local[0]+'test?chat')
  const chatButton=name=>chat.getByRole('button',{name,exact:true})
  await chatButton('Assistente Studio').click()
  await chatButton('Alterar normalidade').click()
  await chatButton('Átrio · A').click()
  await chatButton('Pausar').click()
  await chatButton('Retomar').click()
  await chatButton('Ambos').click()
  const say=async text=>{
    await chat.getByLabel('Mensagem do assistente').fill(text)
    await chatButton('Enviar mensagem').click()
  }
  await say('1 a 2')
  await chat.waitForFunction(()=>sessionStorage.threads?.includes('intervalo masculino'))
  await chat.reload()
  await chatButton('Assistente Studio').click()
  await say('3 a 4')
  assert.equal(await chat.evaluate(()=>window.applied),undefined)
  await chatButton('Aplicar alterações').click()
  assert.deepEqual(await chat.evaluate(()=>window.applied.payload.normality.faixas),[{sexo:'F',min:1,max:2},{sexo:'M',min:3,max:4}])
  await chat.getByText('Voz e preferências').click()
  await chatButton('Conversação contínua').click()
  await chat.evaluate(()=>window.dictate('Olá assistente, quero alterar uma normalidade'))
  await chat.getByRole('searchbox',{name:'Buscar medida'}).waitFor()
  await chatButton('Encerrar conversa por voz').click()
  await chatButton('Cancelar').click()
  await chatButton('Nova conversa').click()
  await chat.setViewportSize({width:390,height:844})
  const bounds=await chat.locator('.conversation').boundingBox()
  assert.ok(bounds.x>=0 && bounds.x+bounds.width<=390)
  await chat.close()
  console.log('Chat, retomada e revisão OK')
  if(process.env.MRD_V3) {
    const page=await browser.newPage({viewport:{width:1788,height:950}})
    page.setDefaultTimeout(6000)
    page.on('pageerror',e=>console.error(e.message))
    await page.goto(server.resolvedUrls.local[0]+'test?standalone')
    await page.locator('input[type=file]').first().setInputFiles(process.env.MRD_V3)
    const prompt=page.getByLabel('Instrução para a IA')
    await page.getByRole('button',{name:'Assistente Studio',exact:true}).click()
    await page.getByLabel('Mensagem do assistente').fill('Quero alterar uma normalidade')
    await page.getByRole('button',{name:'Enviar mensagem'}).click()
    await page.getByText(/Gostaria de adicionar uma coluna/).waitFor()
    assert.equal(await prompt.inputValue(),'')
    const reply=page.getByRole('log')
    await reply.getByText('Regras locais',{exact:true}).waitFor()
    const ask=async text=>{
      await page.getByLabel('Mensagem do assistente').fill(text)
      await page.getByRole('button',{name:'Enviar mensagem'}).click()
    }
    await ask('Ajuste a aparência do impresso')
    await reply.getByText('Composer 2.5',{exact:true}).waitFor()
    await ask('Revise os vínculos do impresso')
    await reply.getByText('Alternativa local após falha da IA',{exact:true}).waitFor()
    await page.evaluate(()=>{delete window.lastRequest})
    assert.equal(await page.evaluate(()=>!!window.lastRequest),false)
    await page.getByRole('button',{name:'Fechar conversa'}).click()
    const helpButton=page.getByRole('button',{name:'O que posso fazer?'})
    await helpButton.click()
    const search=page.getByRole('searchbox',{name:'Buscar comandos'})
    await search.fill('sem resultado')
    await page.getByText('Nenhum comando encontrado.').waitFor()
    await search.fill('vínculos')
    await page.getByRole('button',{name:/Revisar vínculos.*alternativa local/}).click()
    assert.equal(await prompt.inputValue(),'Revise os vínculos do impresso.')
    assert.equal(await page.evaluate(()=>!!window.lastRequest),false)
    await prompt.fill('Adicione o Volume do AE abaixo do Atrio esquerdo')
    const generate=page.getByRole('button',{name:'Gerar proposta'})
    await generate.click()
    await page.getByText(/Associe um modelo com a medida/).waitFor()
    const camposScript=[{tipo:'numero',nome:'VOLAE',descricao:'Volume do AE',medida:'ml'}]
    await page.getByLabel('Modelo de laudo').setInputFiles({name:'teste.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({camposScript}))})
    await page.getByText(/teste.json · 1 campo · 1 medida/).waitFor()
    await page.getByText('Átrio Esquerdo',{exact:true}).first().click()
    await helpButton.click()
    await search.fill('VR_VOLAE')
    await page.getByText(/Para ditar.*Volume do AE.*Átrio Esquerdo/).waitFor()
    const local=page.getByRole('button',{name:/Volume do AE abaixo da linha.*Local/})
    await local.click()
    assert.match(await prompt.inputValue(),/VR_VOLAE abaixo de Átrio Esquerdo/)
    assert.equal(await prompt.evaluate(element=>document.activeElement===element),true)
    await generate.click()
    await page.getByRole('button',{name:'Aplicar alteração'}).click()
    assert.equal(await page.evaluate(()=>!!window.lastRequest),false)
    const download=page.waitForEvent('download')
    await page.getByRole('button',{name:'Baixar impresso'}).click()
    const result=readMrd(await readFile(await (await download).path()),'ux')
    const rows=result.pages.find(p=>p.number===1).elements.find(e=>e.cells?.[2]?.[0]==='Átrio Esquerdo').cells
    assert.deepEqual(rows[3],['Volume do AE','<<VR_VOLAE>>','ml',''])
    assert.equal(rows[4][0],'Ventr. Direito')
    await prompt.fill('Insira a Medida adicional acima do Átrio Esquerdo')
    await generate.click()
    await page.getByLabel('Vincular medida').waitFor()
    await page.getByLabel('Modelo de laudo').setInputFiles({name:'novo.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({camposScript:[...camposScript,{tipo:'numero',nome:'EXTRA',descricao:'Outro campo',medida:'mm'}]}))})
    await page.getByText(/novo.json · 2 campos · 2 medidas/).waitFor()
    await generate.click()
    await page.getByLabel('Vincular medida').selectOption('VR_EXTRA')
    await page.getByRole('button',{name:'Aplicar alteração'}).click()
    const secondDownload=page.waitForEvent('download')
    await page.getByRole('button',{name:'Baixar impresso'}).click()
    const second=readMrd(await readFile(await (await secondDownload).path()),'ux')
    const changed=second.pages.find(p=>p.number===1).elements.find(e=>e.cells?.[3]?.[0]==='Átrio Esquerdo').cells
    assert.deepEqual(changed[2],['Medida adicional','<<VR_EXTRA>>','mm',''])
    assert.deepEqual(changed[4],rows[3])
    const origin=page.getByRole('tablist',{name:'Origem das variáveis'})
    const variables=page.locator('#mrd-variables')
    if(process.env.MRD_V3_SCRIPT) {
      await page.getByLabel('Modelo de laudo').setInputFiles(process.env.MRD_V3_SCRIPT)
      await origin.getByRole('tab',{name:'Modelo 107',selected:true}).waitFor()
      assert.equal(await variables.locator('h3').count(),12)
      assert.match(await variables.locator('h3').first().innerText(),/DADOS DO PACIENTE/i)
      await page.getByLabel('Pesquisar variáveis').fill('hipertensao')
      assert.equal(await variables.locator('h3').count(),1)
      await page.getByLabel('Pesquisar variáveis').fill('')
    }
    const fields=[{tipo:'textoCurto',nome:'OBS_TESTE',descricao:'Observação de teste'}]
    await page.getByLabel('Modelo de laudo').setInputFiles({name:'texto.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({camposScript:fields}))})
    await origin.getByRole('tab',{name:'Modelo 1',exact:true,selected:true}).waitFor()
    assert.equal(await variables.locator('button').count(),1)
    await origin.getByRole('tab',{name:/Modelo/}).press('ArrowRight')
    await origin.getByRole('tab',{name:/Sem vínculo/,selected:true}).waitFor()
    await variables.getByText('VR_EXTRA',{exact:false}).first().waitFor()
    await origin.getByRole('tab',{name:/Sistema/}).click()
    assert.equal(await variables.getByText(/VR_OBS_TESTE/).count(),0)
    const counts=(await origin.locator('b').allTextContents()).map(Number)
    assert.equal(counts[0],counts[1]+counts[2]+counts[3])
    await origin.getByRole('tab',{name:/Modelo/}).click()
    await variables.getByRole('button',{name:/Observação de teste/}).click()
    await page.locator('.element').filter({hasText:'VR_OBS_TESTE'}).first().waitFor()
    const resize=page.getByRole('separator',{name:'Ajustar largura do painel lateral'})
    await resize.press('End')
    assert.equal(Math.round((await page.locator('.inspector').boundingBox()).width),600)
    const grip=await resize.boundingBox()
    await page.mouse.move(grip.x+grip.width/2,grip.y+90)
    await page.mouse.down()
    await page.mouse.move(grip.x+grip.width/2+110,grip.y+90,{steps:3})
    await page.mouse.up()
    assert.equal(Math.round((await page.locator('.inspector').boundingBox()).width),490)
    await page.getByText('Volume do AE',{exact:true}).first().click()
    await helpButton.click()
    await page.getByRole('button',{name:/Mover medida entre tabelas/}).click()
    assert.match(await prompt.inputValue(),/Mova “Volume do AE” abaixo de/)
    await generate.click()
    await page.getByRole('button',{name:'Aplicar alteração'}).click()
    const movedDownload=page.waitForEvent('download')
    await page.getByRole('button',{name:'Baixar impresso'}).click()
    await page.getByRole('button',{name:'Baixar mesmo assim'}).click()
    const moved=readMrd(await readFile(await (await movedDownload).path()),'ux')
    const tables=moved.pages.find(p=>p.number===1).elements.filter(e=>e.cells)
    assert.equal(tables[0].cells.some(row=>row[0]==='Volume do AE'),false)
    assert.deepEqual(tables[1].cells.find(row=>row[0]==='Volume do AE'),rows[3])
    await prompt.fill('Exclua o Volume do AE')
    await generate.click()
    await page.getByText(/Remover · linha \d+ · Volume do AE/).waitFor()
    await page.getByRole('button',{name:'Aplicar alteração'}).click()
    assert.equal(await page.locator('.element.table').getByText('Volume do AE',{exact:true}).count(),0)
    assert.equal(await page.evaluate(()=>!!window.lastRequest),false)
    await page.close()
    console.log('V3 independente OK')
    const pair=await browser.newPage({viewport:{width:1600,height:950}})
    pair.setDefaultTimeout(6000)
    await pair.addInitScript(value=>{window.fixture=value;window.calls=[]},(await readFile(process.env.MRD_V3)).toString('base64'))
    await pair.goto(server.resolvedUrls.local[0]+'test?linked')
    await pair.getByRole('button',{name:'Assistente Studio'}).click()
    await pair.getByLabel('Mensagem do assistente').fill('Mova Átrio Esquerdo abaixo de Volume diastólico final do VE no modelo e na impressão')
    await pair.getByRole('button',{name:'Enviar mensagem'}).click()
    await pair.getByRole('log').getByText(/Modelo · Mova/).waitFor()
    assert.deepEqual(await pair.evaluate(()=>window.calls),[])
    await pair.getByRole('button',{name:'Aplicar proposta'}).click()
    await pair.getByRole('button',{name:'Desfazer',exact:true}).click()
    await pair.getByRole('button',{name:'Refazer',exact:true}).click()
    assert.deepEqual(await pair.evaluate(()=>window.calls),[['move',5],['undo',5],['redo',5]])
    await pair.close()
    console.log('Revisão conjunta OK')
  }
  for(const target of ['ux','flex']){
    const p=await browser.newPage({viewport:{width:1400,height:920}})
    p.setDefaultTimeout(7000)
    p.on('pageerror',e=>console.error(e.message))
    p.on('console',m=>{if(m.type()==='error') console.error(m.text())})
    await p.addInitScript(()=>{
      window.SpeechRecognition=class {
        start(){this.onresult({results:[[{transcript:'Inclua VR_MEDICO no cabeçalho'}]]})}
        stop(){this.onend?.()}
        abort(){}
      }
    })
    await p.goto(server.resolvedUrls.local[0]+'test?'+target)
    const click=name=>p.getByRole('button',{name,exact:true}).click()
    await p.locator('html').evaluate(el=>el.dataset.studioTheme='light')
    await p.getByRole('button',{name:/Inserir variável/}).click()
    assert.match(await p.getByLabel('Instrução para a IA').inputValue(),/Insira a variável/)
    const draft = await p.getByLabel('Instrução para a IA').inputValue()
    await click('Propriedades')
    await click('Assistente de IA')
    assert.equal(await p.getByLabel('Instrução para a IA').inputValue(),draft)
    await p.getByRole('button',{name:/Ajustar texto/}).click()
    assert.match(await p.getByLabel('Instrução para a IA').inputValue(),/Ajuste o texto/)
    await p.getByRole('button',{name:/Gerar seção/}).click()
    assert.match(await p.getByLabel('Instrução para a IA').inputValue(),/Crie a seção/)
    await p.getByRole('button',{name:/Analisar modelo/}).click()
    await p.getByRole('button',{name:'Aplicar alteração'}).waitFor()
    assert.match(await p.evaluate(()=>window.lastRequest.instruction),/Revise os vínculos/)
    await click('Cancelar')
    await p.getByLabel('Instrução para a IA').fill('')
    await click('Ditar instrução')
    await click('Parar ditado')
    assert.equal(await p.getByLabel('Instrução para a IA').inputValue(),'Inclua VR_MEDICO no cabeçalho')
    assert.equal(await p.locator('.text.element').count(),0)
    await click('Gerar proposta')
    await click('Aplicar alteração')
    assert.equal(await p.evaluate(()=>window.lastRequest.instruction),'Inclua VR_MEDICO no cabeçalho')
    await p.locator('.text.element').filter({hasText:'VR_MEDICO'}).waitFor()
    await click('Desfazer')
    await p.getByLabel('Página',{exact:true}).selectOption({label:'Página 1'})
    await click('Medidas (1)')
    await click('Aplicar (1)')
    await p.locator('.cell').getByText('Aorta').click()
    await click('Texto')
    await click('Propriedades')
    const input=p.locator('.properties textarea')
    await input.fill('Impressão')
    await input.blur()
    await p.locator('.text.element').click()
    await p.keyboard.press('Control+c')
    await p.keyboard.press('Control+v')
    assert.equal(await p.locator('.text.element').count(),2)
    await p.keyboard.press('Control+z')
    assert.equal(await p.locator('.text.element').count(),1)
    await p.keyboard.press('Control+y')
    await p.getByRole('searchbox').fill('medico')
    await p.locator('button.field').filter({hasText:'VR_MEDICO'}).first().click()
    await click('Prévia')
    await p.getByText('Dra. Ana Exemplo',{exact:true}).waitFor()
    await p.locator('textarea').fill('Linha de teste\n'.repeat(180))
    assert.ok(await p.locator('.sheet').count()>1)
    await p.getByLabel('Zoom').selectOption({label:'Página inteira'})
    await click('Próxima página')
    await p.waitForFunction(()=>document.querySelector('.pager span').textContent.trim().startsWith('2 /'))
    await click('Página anterior')
    await p.getByLabel('Zoom').selectOption({label:'Ajustar largura'})
    await click('Editar')
    const dl=p.waitForEvent('download')
    await click('Baixar impresso')
    const download=await dl
    const path=await download.path()
    if(target==='ux' && process.env.PAGFOTOS_ROOT){
      // Exercise the existing UX rendering routines in isolation with their local Quill.
      const dir=process.env.PAGFOTOS_ROOT+'/wwwroot/js/'
      const js=await readFile(dir+'mdw/PagFotos.js','utf8')
      const render=js.slice(js.indexOf('function criarDivPagina('),js.indexOf('function rgbToHex('))
      const ux=await browser.newPage()
      await ux.setContent('<input type="checkbox" id="btnDestacarMargens">')
      await ux.addScriptTag({path:dir+'outros/quill.min.js'})
      await ux.addScriptTag({content:'function mousedownObjeto(){} function editarObjeto(){} '+render})
      const body=await ux.evaluate(report=>{
        const page=n=>report.pagina.find(p=>p.numero===n)
        const paper=window.criarDivPagina(page(1),page(-100),page(-200))
        document.body.appendChild(paper)
        return paper.innerText
      },JSON.parse(await readFile(path,'utf8')))
      for(const token of ['VR_AO','VR_MEDICO','Impressão','Laudo 1']) assert.ok(body.includes(token),body)
      console.log('PagFotos.js + Quill OK')
      await ux.close()
    }
    const direct = await browser.newPage({viewport:{width:1440,height:900}})
    direct.setDefaultTimeout(6000)
    await direct.goto(server.resolvedUrls.local[0]+'test?standalone')
    const picker = direct.locator('input[type=file]').first()
    await picker.setInputFiles({name:'modelo.json',mimeType:'application/json',buffer:Buffer.from('{"camposScript":[]}')})
    await direct.getByRole('alert').waitFor()
    await picker.setInputFiles({name:download.suggestedFilename(),mimeType:'application/octet-stream',buffer:await readFile(path)})
    await direct.locator('.element.text').filter({hasText:'Impressão'}).first().dblclick()
    const content = direct.locator('.properties textarea')
    await content.fill('Impresso independente')
    await content.blur()
    const exportEvent = direct.waitForEvent('download')
    await direct.getByRole('button',{name:'Baixar impresso'}).click()
    const exported = await exportEvent
    assert.equal(exported.suggestedFilename(),download.suggestedFilename())
    const edited = await readFile(await exported.path())
    assert.ok(readMrd(edited,target).pages.some(page=>page.elements.some(e=>e.text==='Impresso independente')))
    await direct.locator('.mrd input[type=file]:not([aria-label])').setInputFiles({name:exported.suggestedFilename(),mimeType:'application/octet-stream',buffer:edited})
    await direct.locator('.element.text').filter({hasText:'Impresso independente'}).first().waitFor()
    await direct.close()
    console.log('Editor independente',target,'OK')
    const doc=readMrd(await readFile(path),target)
    const elements=doc.pages.find(pg=>pg.number===1).elements
    assert.ok(elements.some(e=>e.text==='Impressão'))
    assert.ok(elements.some(e=>e.text==='<<VR_MEDICO>>'))
    assert.ok(elements.some(e=>e.cells?.[1]?.[1]==='<<VR_AO>>'))
    await p.locator('input[type=file]').setInputFiles(path)
    await p.getByText('Impressão',{exact:true}).first().waitFor()
    if(target==='ux' && process.env.MRD_ECO_DIR){
      await p.setViewportSize({width:1700,height:1320})
      await p.locator('html').evaluate(el=>el.dataset.studioTheme='light')
      for(const suffix of ['','_Medidas_Padrao_Studio']){
        const filename='Modelo_Impressão_Ecocardiograma_V2'+suffix+'.json'
        await p.locator('input[type=file]').setInputFiles(process.env.MRD_ECO_DIR+'/'+filename)
        await p.locator('.hint').getByText(filename,{exact:true}).or(p.locator('.hint').filter({hasText:filename})).first().waitFor()
        const paper=p.locator('.paper').first()
        assert.equal(await paper.locator('.table').count(),5)
        assert.equal(await paper.locator('[data-region="-100"]').count(),2)
        assert.equal(await paper.locator('[data-region="-200"]').count(),3)
        assert.ok(!(await paper.innerText()).includes('<<'))
        const stats=await paper.locator('.cell').evaluateAll(cells=>cells.map(el=>{
          const style=getComputedStyle(el)
          return [style.fontWeight,style.whiteSpace,style.borderTopWidth,el.getBoundingClientRect().bottom-el.parentElement.getBoundingClientRect().bottom]
        }))
        assert.ok(stats.every(s=>s[1]==='nowrap'&&s[2]==='0px'&&s[3]<1))
        assert.ok(new Set(stats.map(s=>s[0])).size>=2)
        if(process.env.PAGFOTOS_ROOT){
          const dir=process.env.PAGFOTOS_ROOT+'/wwwroot/js/'
          const js=await readFile(dir+'mdw/PagFotos.js','utf8')
          const reference=await browser.newPage()
          try {
            await reference.setContent('<input type="checkbox" id="btnDestacarMargens">')
            await reference.addScriptTag({path:dir+'outros/quill.min.js'})
            await reference.addScriptTag({content:'function mousedownObjeto(){} function editarObjeto(){} '+
              js.slice(js.indexOf('function criarDivPagina('),js.indexOf('function rgbToHex('))})
            await reference.evaluate(report=>{
              const page=n=>report.pagina.find(pg=>pg.numero===n)
              document.body.appendChild(window.criarDivPagina(page(1),page(-100),page(-200)))
            },JSON.parse(await readFile(process.env.MRD_ECO_DIR+'/'+filename,'utf8')))
            const styles=locator=>locator.evaluateAll(elements=>elements.map(el=>{
              const s=getComputedStyle(el)
              const vertical=s.display==='flex'?{center:'middle','flex-start':'top','flex-end':'bottom'}[s.alignItems]:s.verticalAlign
              return [el.textContent.trim(),s.fontFamily.replace(/['"]/g,''),s.fontSize,s.fontWeight,s.fontStyle,
                s.textDecorationLine,s.color,s.backgroundColor,s.textAlign,vertical,s.whiteSpace,s.borderTopWidth]
            }))
            const expected=reference.locator('table.tabelaMrd td')
            const observed=paper.locator('.cell')
            assert.ok(await expected.count())
            assert.deepEqual(await styles(observed),await styles(expected))
            const trackSizes=await expected.evaluateAll(nodes=>nodes.map(el=>[parseFloat(el.style.width),parseFloat(el.style.height)]))
            const actual=await observed.evaluateAll(nodes=>nodes.map(el=>[el.offsetWidth,el.offsetHeight]))
            actual.forEach(([w,h],i)=>{
              assert.ok(Math.abs(w-trackSizes[i][0])<=1 && Math.abs(h-trackSizes[i][1])<=1,'Dimensões da célula '+i)
            })
          } finally { await reference.close() }
        }
        if(process.env.MRD_SHOT) await paper.screenshot({path:process.env.MRD_SHOT+suffix+'.png'})
        await paper.getByText('VR_TITULO',{exact:true}).click()
        assert.equal(await p.getByLabel('Página',{exact:true}).inputValue(),'0')
        for(const [region,label] of [[-100,'Cabeçalho de teste'],[-200,'Rodapé de teste']]){
          const element=paper.locator(`[data-region="${region}"].text`).first()
          await element.focus()
          const field=p.locator('.properties textarea')
          await field.fill(label)
          await field.blur()
          await element.getByText(label,{exact:true}).waitFor()
          assert.equal(await p.locator('.sheet').count(),1)
          assert.equal(await paper.locator('.table').count(),5)
          await click('Desfazer')
        }
        await paper.locator('.table').first().locator('.cell').first().click()
        await p.getByLabel('Editar linha',{exact:true}).selectOption('duplicate')
        assert.equal(await paper.locator('.table').first().locator('.cell').count(),27)
        await click('Desfazer')
        assert.equal(await paper.locator('.table').first().locator('.cell').count(),24)
        console.log(filename,'OK')
      }
    }
    for(const width of [390,768,1366,1728,1920]){
      await p.setViewportSize({width,height:width===1728?912:width===1920?1080:width===1366?768:844})
      if(width<1200){
        await click('Assistente e propriedades')
        await p.locator('.inspector').waitFor({state:'visible'})
        await p.keyboard.press('Escape')
        await p.locator('.inspector').waitFor({state:'hidden'})
      } else {
        await p.locator('.inspector').waitFor({state:'visible'})
        await p.locator('.library').waitFor({state:'visible'})
      }
      await p.locator('html').evaluate((el,theme)=>el.dataset.studioTheme=theme,width===390?'dark':'light')
      assert.ok(await p.locator('.mrd').evaluate(el=>el.scrollWidth<=el.clientWidth))
    }
    console.log(target,'OK',download.suggestedFilename())
    await p.close()
  }
} finally { await browser.close();await server.close() }
