import { createGestureLayout, projectGestureOrder, magneticTarget, stageGestureMove } from '../utils/studioGestureLayout.ts'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { stripTypeScriptTypes } from 'node:module'
import test from 'node:test'
import { computed, reactive, ref, watch } from 'vue'
import { dropAfterMidpoint, filterGestureCursor, framingHint, handBounds, projectHandBounds } from '../utils/studioGesture.ts'
import { createGestureNavigation, createPinch, minimumNavigationPalm, navigationPose, pinchRatio, resolveMeasureMove, trackingGapMs } from '../utils/studioGesture.ts'

test('pinch requires a stable open hand and ignores tremor between thresholds', () => {
  const pinch = createPinch()
  assert.equal(pinch.sample(0.1, 0), undefined)
  assert.equal(pinch.sample(0.1, 120), undefined)
  pinch.sample(0.6, 160)
  pinch.sample(0.6, 260)
  pinch.sample(0.15, 300)
  pinch.sample(0.35, 360)
  pinch.sample(0.15, 400)
  assert.equal(pinch.sample(0.15, 500), 'grab')
  assert.equal(pinch.sample(0.35, 540), undefined)
  pinch.sample(0.6, 580)
  assert.equal(pinch.sample(0.6, 680), 'release')
  assert.equal(pinch.sample(0.6, 780), undefined)
})

test('a missing hand or a stale frame cancels a pinch and disarms release', () => {
  for (const lost of [[null, 250], [0.6, 600]]) {
    const pinch = createPinch()
    pinch.sample(0.6, 0)
    pinch.sample(0.6, 100)
    pinch.sample(0.15, 120)
    assert.equal(pinch.sample(0.15, 220), 'grab')
    assert.equal(pinch.sample(...lost), 'lost')
    assert.equal(pinch.sample(0.6, lost[1] + 100), undefined)
    assert.equal(pinch.sample(0.6, lost[1] + 200), undefined)
  }
})

test('pinch distance is normalized by palm size and camera aspect ratio', () => {
  const hand = new Array(21)
  hand[0] = { x: 0, y: 0, z: 0 }
  hand[9] = { x: 0, y: 0.2, z: 0 }
  hand[4] = { x: 0.1, y: 0.1, z: 0 }
  hand[8] = { x: 0.15, y: 0.1, z: 0 }
  assert.ok(Math.abs(pinchRatio(hand, 2) - 0.5) < 1e-9)
  assert.ok(Math.abs(pinchRatio(hand.map(p => ({ x: p.x / 2, y: p.y / 2, z: p.z })), 2) - 0.5) < 1e-9)
})

const sections = [{ id: 'left', items: ['weight', 'height', 'surface'] }, { id: 'right', items: [] }]
test('a small hand can complete a stable pinch with noisy fingertip depth', () => {
  const hand = []
  hand[0] = { x: 0.5, y: 0.6, z: 0 }
  hand[9] = { x: 0.5, y: 0.53, z: 0 }
  hand[4] = { x: 0.51, y: 0.49, z: -0.02 }
  hand[8] = { x: 0.50, y: 0.49, z: -0.05 }
  const pinch = createPinch()
  pinch.sample(0.65, 0)
  pinch.sample(0.65, 110)
  const ratio = pinchRatio(hand, 1.5)
  pinch.sample(ratio, 160)
  assert.equal(pinch.sample(ratio, 270), 'grab')
})
test('resolves downward reorder, cross-column and empty section using the same anchor', () => {
  assert.equal(resolveMeasureMove(sections, { sourceId: 'weight', sectionId: 'left', beforeItemId: 'surface' }), 1)
  assert.equal(resolveMeasureMove(sections, { sourceId: 'surface', sectionId: 'left', beforeItemId: 'weight' }), 0)
  assert.equal(resolveMeasureMove(sections, { sourceId: 'weight', sectionId: 'right', beforeItemId: null }), 0)
  for (const beforeItemId of ['weight', 'height', 'removed']) {
    assert.equal(resolveMeasureMove(sections, { sourceId: 'weight', sectionId: 'left', beforeItemId }), null)
  }
})

test('pointing requires the same row for 600 ms and tolerates motion within it', () => {
  const navigation = createGestureNavigation()
  const point = { x: 100, y: 100 }
  navigation.sample('measure', point, 0)
  navigation.sample('measure', point, 200)
  navigation.sample('section', point, 400)
  navigation.sample('section', point, 600)
  assert.equal(navigation.sample('section', { x: 130, y: 100 }, 800).selected, false)
  const stable = { x: 126, y: 101 }
  assert.equal(navigation.sample('section', stable, 1000).selected, true)
  assert.equal(navigation.sample('section', stable, 1200).selected, false)
  assert.equal(navigation.sample('section', stable, 1500).progress, 0)
})

test('an uncertain hand briefly pauses selection and cannot confirm it', () => {
  const point = { x: 100, y: 120 }
  const navigation = createGestureNavigation()
  for (const at of [0, 200, 400, 550]) navigation.sample('height', point, at)
  const uncertain = navigation.sample('height', point, 610, 'uncertain-point')
  assert.ok(uncertain.progress > 0 && uncertain.progress < 1)
  assert.equal(uncertain.selected, false)
  assert.equal(navigation.sample('height', point, 640).selected, false)
  assert.equal(navigation.sample('height', point, 690).selected, true)
  assert.equal(navigation.sample('weight', point, 700, 'uncertain-point').progress, 0)
  assert.equal(navigation.sample('weight', point, 710).selected, false)
  assert.equal(navigation.sample('weight', point, 830, 'uncertain-point').selected, false)
  assert.equal(navigation.sample('weight', point, 875).progress, 0)
})

test('palm uses a neutral zone and must stabilize again after a reset', () => {
  const navigation = createGestureNavigation()
  const sample = (y, at) => navigation.sample('palm', { x:100, y }, at, 'palm')
  sample(100, 0)
  sample(100, 200)
  assert.equal(sample(101, 350).scrolling, true)
  assert.equal(sample(112, 400).speed, 0)
  assert.equal(sample(300, 500).speed, 720)
  assert.ok(sample(50, 600).speed < 0)
  navigation.reset()
  assert.equal(sample(100, 610).scrolling, false)
  assert.equal(sample(100, 800).scrolling, false)
  assert.equal(sample(100, 960).scrolling, true)
})

test('navigation distinguishes pointing and palm and yields to pinch or distance', () => {
  const hand = Array.from({length:21}, () => ({x:0.5, y:0.5, z:0}))
  hand[0].y = 0.65
  for (const base of [5,9,13,17]) {
    hand[base+1].y = 0.47
    hand[base+3].y = 0.40
  }
  assert.equal(navigationPose(hand, 1, 0.8), 'palm')
  for (const tip of [12,16,20]) hand[tip].y = 0.48
  assert.equal(navigationPose(hand, 1, 0.8), 'point')
  hand[12].y = 0.446
  assert.equal(navigationPose(hand, 1, 0.4), 'point')
  hand[16].y = 0.446
  assert.equal(navigationPose(hand, 1, 0.4), 'uncertain-point')
  assert.equal(navigationPose(hand, 1, 0.34), null)
  hand[0].y = 0.55
  assert.equal(navigationPose(hand, 1, 0.8), null)
})

test('mirror and zoom project hand bounds around the center of the frame', () => {
  const bounds = handBounds([{ x:0.125,y:0.25,z:0 }, { x:0.5,y:0.75,z:0 }])
  for (const [zoom, right, top] of [[1,0.875,0.25], [1.5,1.0625,0.125], [2,1.25,0]]) {
    assert.deepEqual(projectHandBounds(bounds, zoom), { left:0.5, right, top, bottom:1-top })
  }
  assert.match(framingHint(null, 0, 1), /Mostre/)
  assert.match(framingHint({ ...bounds, left:0.02 }, 0.2, 1), /Centralize/)
  assert.match(framingHint(bounds, 0.05, 1), /Aproxime/)
  assert.match(framingHint(bounds, 0.2, 2), /Volte para 1×/)
  assert.equal(framingHint(bounds, 0.2, 1), 'Mão enquadrada.')
})

test('precision filters tremor, retains normal response outside precision and reaches the edge', () => {
  const viewport = { x:1000, y:800 }
  const start = { x:500, y:400 }
  assert.deepEqual(filterGestureCursor(start, { x:503,y:401 }, true, false, viewport), start)
  assert.equal(filterGestureCursor(start, { x:600,y:400 }, false, false, viewport).x, 524)
  assert.equal(filterGestureCursor(start, { x:600,y:400 }, true, false, viewport).x, 516)
  assert.equal(filterGestureCursor(start, { x:600,y:400 }, true, true, viewport).x, 512)
  let point = start
  for (let i=0; i<100; i++) point = filterGestureCursor(point, { x:999,y:0 }, true, true, viewport)
  assert.deepEqual(point, { x:999,y:0 })
})

test('drop side is stable within 8 px and resets on a new row', () => {
  assert.equal(dropAfterMidpoint(7, false), false)
  assert.equal(dropAfterMidpoint(9, false), true)
  assert.equal(dropAfterMidpoint(-8, true), true)
  assert.equal(dropAfterMidpoint(-9, true), false)
  assert.equal(dropAfterMidpoint(1, undefined), true)
})

test('two pinches retain independent ownership and release only stages a batch', async () => {
  const component = await readFile(new URL('../components/studio/GestureBoard.vue', import.meta.url), 'utf8')
  const script = stripTypeScriptTypes(component.match(/<script setup lang="ts">([\s\S]*?)<\/script>/)[1].replace(/^import .*$/gm,''))
  const makeRow = (id, section) => ({
    dataset: {gestureItem:id, gestureSection:section, gestureLabel:id},
    closest(selector) { return selector==='[data-gesture-section]' ? this : null },
    getBoundingClientRect: () => ({top:0,height:20,bottom:20,left:0,width:100})
  })
  const rows = [makeRow('peso','a'),makeRow('altura','a'),makeRow(null,'b')]
  let drop = false
  const model = {querySelectorAll:selector=>selector==='[data-gesture-section]'?rows:[], contains:el=>rows.includes(el)}
  const calls = []
  const props = {model,active:true,precision:false,disabled:false,applyPositions:async moves=>{calls.push(moves);return true}}
  const hit = p => {
    const node = drop ? rows[2] : rows[p.x<500?0:1]
    return {node,id:node.dataset.gestureItem,section:node.dataset.gestureSection,x:p.x-8,y:p.y-8,width:100,height:20}
  }
  const api = {stageGestureMove,projectGestureOrder,createGestureLayout:()=>({hit,invalidate(){}}),defineProps:()=>props,defineExpose:()=>{},ref,reactive,computed,watch:()=>{},onBeforeUnmount:()=>{},createPinch,pinchRatio,resolveMeasureMove,trackingGapMs,dropAfterMidpoint,filterGestureCursor,innerWidth:1000,innerHeight:800,
    document:{elementsFromPoint:x=>[drop?rows[2]:rows[x<500?0:1]]}}
  const board = new Function(...Object.keys(api),script+'\nrefresh();return {sample,tracks,pending,review,confirmPositions,undo,trackingLost,freeze,stage}')(...Object.values(api))
  function hand(side,ratio) {
    const x = side==='Left'?0.7:0.3
    const points = Array.from({length:21},()=>({x,y:0.5,z:0}))
    points[9].y=0.7
    points[4].x=x+ratio*0.2
    return {side,confidence:1,points}
  }
  const both = (ratio,time) => board.sample([hand('Right',ratio),hand('Left',ratio)],time,1)
  both(0.7,0);both(0.7,110);both(0.1,150);both(0.1,260)
  assert.equal(board.tracks.Left.held,'peso')
  assert.equal(board.tracks.Right.held,'altura')
  board.sample([hand('Right',0.1)],290,1)
  assert.equal(board.pending.value.length,0)
  both(0.1,320)
  drop=true
  both(0.1,340)
  drop=false // opening the pinch moves both raw fingertips back across the boundary
  both(0.7,350);both(0.7,460)
  assert.deepEqual(calls,[])
  assert.deepEqual(board.review.value[0].items,['peso','altura'])
  const last = board.pending.value[1]
  board.undo()
  assert.deepEqual(board.review.value[0].items,['peso'])
  board.stage([...board.pending.value,last])
  await board.confirmPositions()
  assert.deepEqual(calls[0].map(m=>m.sourceId),['peso','altura'])
  both(0.1,500);both(0.1,620)
  board.trackingLost()
  assert.equal(board.tracks.Left.interrupted,true)
  assert.equal(board.tracks.Left.held,'peso')
  both(0.7,700);both(0.7,820)
  assert.equal(board.pending.value.length,0)
  board.freeze()
  assert.equal(board.tracks.Left.held,'')
})

test('prévia com altura fracionária estabiliza e não reinicia a transição ao rolar', t => {
  const setup = {
    window: {addEventListener(){},removeEventListener(){}},
    ResizeObserver: class { observe(){} disconnect(){} },
    getComputedStyle: node => ({translate:node.current ?? node.style.translate})
  }
  for (const [key,value] of Object.entries(setup)) {
    const prior = Object.getOwnPropertyDescriptor(globalThis,key)
    Object.defineProperty(globalThis,key,{value,configurable:true})
    t.after(()=>prior ? Object.defineProperty(globalThis,key,prior) : delete globalThis[key])
  }
  let scroll = 0
  const classList = {add(){},remove(){},toggle(){}}
  function row(section,id,left,top) {
    let margin = ''
    const style = {
      translate:'',
      set marginBottom(v) { margin = v ? Number.parseFloat(v).toFixed(3)+'px' : '' },
      get marginBottom() { return margin },
      removeProperty(key) { if (key==='translate') this.translate=''; else margin='' }
    }
    return {classList,style,dataset:{gestureSection:section,gestureItem:id},
      getBoundingClientRect(){
        const [x,y] = (this.current ?? style.translate).split(' ').map(parseFloat)
        return {left:left+(x||0),top:top-scroll+(y||0),width:420,height:122.1875}
      }}
  }
  const peso = row('a','peso',8,100)
  const end = row('b',undefined,448,230.1875)
  const rows = [peso,row('a',undefined,8,230.1875),row('b','aorta',448,100),end]
  const layout = createGestureLayout()
  layout.attach({classList,querySelectorAll:()=>rows})
  const order = [{id:'a',items:[]},{id:'b',items:['peso','aorta']}]
  const update = ()=>layout.update(order,order,[],[],[])
  layout.measure()
  update()
  assert.equal(end.style.marginBottom,'130.188px')
  assert.equal(layout.measure(),true)
  update()
  assert.equal(layout.measure(),false)
  scroll = 30
  peso.current = '220px'
  layout.invalidate()
  layout.measure()
  assert.equal(peso.style.translate,'440px 0px')
  update()
  assert.equal(peso.style.translate,'440px 0px')
  assert.equal(layout.hit({x:460,y:75}).id,'peso')
  layout.attach(null)
  assert.equal(peso.style.translate,'')
  assert.equal(end.style.marginBottom,'')
})

test('magnetismo tolera oscilações na borda e deixa o espaço livre disponível', () => {
  const a={node:{},x:10,y:10,width:180,height:50}
  const b={...a,node:{},y:66}
  assert.equal(magneticTarget([a,b],{x:194,y:62}),a)
  assert.equal(magneticTarget([a,b],{x:50,y:66},a.node),a)
  assert.equal(magneticTarget([a,b],{x:50,y:75},a.node),b)
  assert.equal(magneticTarget([a,b],{x:230,y:70}),undefined)
})

test('mover uma âncora novamente mantém a ordem e uma operação por medida', () => {
  const base = [{id:'a',items:['peso','altura','tronco']},{id:'b',items:[]}]
  const prior = [{sourceId:'peso',sectionId:'b',beforeItemId:null},{sourceId:'altura',sectionId:'b',beforeItemId:'peso'}]
  const next = stageGestureMove(base,prior,{sourceId:'peso',sectionId:'a',beforeItemId:null})
  assert.equal(new Set(next.map(m=>m.sourceId)).size,next.length)
  assert.deepEqual(projectGestureOrder(base,next),[{id:'a',items:['tronco','peso']},{id:'b',items:['altura']}])
  assert.deepEqual(stageGestureMove(base,prior.slice(0,1),{sourceId:'peso',sectionId:'a',beforeItemId:'altura'}),[])
})
test('revisão e encaixe usam a mesma ordem, incluindo seção vazia e correção', () => {
  const sections = [{id:'a',items:['peso','altura','tronco']},{id:'b',items:[]}]
  const moves = ['tronco','peso'].map(sourceId=>({sourceId,sectionId:'b',beforeItemId:null}))
  assert.deepEqual(projectGestureOrder(sections,moves),[{id:'a',items:['altura']},{id:'b',items:['tronco','peso']}])
  assert.equal(projectGestureOrder(sections,[{sourceId:'peso',sectionId:'b',beforeItemId:'altura'}]),null)
  assert.deepEqual(sections[0].items,['peso','altura','tronco'])
})
