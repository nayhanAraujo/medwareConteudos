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

const component = await readFile(new URL('../components/studio/GestureControls.vue', import.meta.url), 'utf8')
const script = stripTypeScriptTypes(component.match(/<script setup lang="ts">([\s\S]*?)<\/script>/)[1].replace(/^import .*$/gm, ''))
function fixture(precision = false, initiallyGrabbing = true) {
  const elements = [
    { gestureSection: 'left', gestureItem: 'weight', gestureNext: 'height' },
    { gestureSection: 'left', gestureItem: 'height' },
    { gestureSection: 'right' }
  ].map(dataset => ({
    dataset: { ...dataset, gestureSelect: dataset.gestureSection, gestureSelectItem: dataset.gestureItem },
    closest(selector) { return selector === '[data-gesture-select]' && !dataset.gestureItem ? null : this },
    getBoundingClientRect: () => ({ top: 200, bottom: 300, height: 100, left: 300, width: 400 })
  }))
  let hit = elements[0]
  let modal = false
  const document = {
    querySelectorAll: () => modal ? [{ getClientRects: () => [1] }] : [],
    elementFromPoint: () => hit
  }
  const props = reactive({
    revision: 1, suspended: '',
    model: { contains: node => elements.includes(node), querySelectorAll: () => elements }
  })
  const events = []
  const setup = new Function(
    'defineProps', 'defineEmits', 'useRuntimeConfig', 'ref', 'watch', 'onMounted', 'onBeforeUnmount',
    'createPinch', 'pinchRatio', 'resolveMeasureMove', 'trackingGapMs', 'window', 'document', 'getComputedStyle',
    'createGestureNavigation', 'minimumNavigationPalm', 'navigationPose',
    'inject', 'computed', 'dropAfterMidpoint', 'filterGestureCursor', 'framingHint', 'handBounds', 'projectHandBounds',
    script + '\nreturn { updateHand, escape, grabbed, line, outline, progress }'
  )
  const view = setup(
    () => props, () => (type, move) => events.push([type, move]), () => ({ app: { baseURL: '/' } }),
    ref, watch, () => {}, () => {}, createPinch, pinchRatio, resolveMeasureMove, trackingGapMs,
    { innerWidth: 1100, innerHeight: 800 }, document, () => ({ visibility: 'visible' }),
    createGestureNavigation, minimumNavigationPalm, navigationPose,
    (_, defaults) => ({ ...defaults(), precision: ref(precision) }), computed,
    dropAfterMidpoint, filterGestureCursor, framingHint, handBounds, projectHandBounds
  )
  function sample(ratio, time) {
    const hand = []
    hand[0] = { x: 0, y: 0, z: 0 }
    hand[9] = { x: 0, y: 0.2, z: 0 }
    hand[8] = { x: 0.5, y: 0.36, z: 0 }
    hand[4] = { x: 0.5 - ratio * 0.2, y: 0.36, z: 0 }
    view.updateHand(hand, time, 1)
  }
  if (initiallyGrabbing) {
    sample(0.6, 0)
    sample(0.6, 100)
    sample(0.15, 120)
    sample(0.15, 220)
    assert.equal(view.grabbed.value, 'weight')
  }
  return {
    props, view, events, sample,
    release: () => { sample(0.6, 250); sample(0.6, 350); sample(0.6, 450) },
    pointAt: index => { hit = elements[index] },
    openModal: () => { modal = true }
  }
}

test('one confirmed release sends one move after the target row', () => {
  const gesture = fixture()
  gesture.pointAt(1)
  gesture.release()
  assert.deepEqual(gesture.events, [['move', { sourceId: 'weight', sectionId: 'left', beforeItemId: null }]])
  assert.equal(gesture.view.line.value, null)
})

test('releasing over the end of an empty section sends its stable ID', () => {
  const gesture = fixture()
  gesture.pointAt(2)
  gesture.release()
  assert.deepEqual(gesture.events, [['move', { sourceId: 'weight', sectionId: 'right', beforeItemId: null }]])
})

test('release cannot move the measure after cancellation or over an invalid target', () => {
  for (const cancel of [
    gesture => { gesture.props.revision++ },
    gesture => { gesture.props.suspended = 'Voz ativa' },
    gesture => { gesture.props.pinchSuspended = true },
    gesture => gesture.openModal(),
    gesture => gesture.view.escape({ key: 'Escape' }),
    gesture => gesture.view.updateHand(null, 240, 1),
    gesture => gesture.pointAt(-1),
    gesture => gesture.pointAt(0)
  ]) {
    const gesture = fixture()
    gesture.pointAt(2)
    cancel(gesture)
    gesture.release()
    assert.deepEqual(gesture.events, [])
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

test('a hover outline does not select a measure and confirmed pointing emits its exact target', () => {
  const gesture = fixture(true, false)
  gesture.sample(0.65, 0)
  assert.ok(gesture.view.outline.value)
  assert.equal(gesture.view.progress.value, 0)
  assert.deepEqual(gesture.events, [])
  const hand = Array.from({length:21}, () => ({ x:0.5, y:0.5, z:0 }))
  hand[0].y = 0.65
  hand[6].y = 0.47
  hand[8].y = 0.40
  hand[4].y = 0.46
  gesture.pointAt(1)
  for (const at of [100, 300, 500]) gesture.view.updateHand(hand, at, 1)
  gesture.props.pinchSuspended = true
  gesture.view.updateHand(hand, 699, 1)
  assert.deepEqual(gesture.events, [])
  gesture.view.updateHand(hand, 700, 1)
  gesture.view.updateHand(hand, 800, 1)
  gesture.view.updateHand(null, 900, 1)
  assert.deepEqual(gesture.events, [['select', { sectionId: 'left', itemId: 'height' }]])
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

test('precision cannot commit after leaving a drop target or cancelling', () => {
  const invalid = fixture(true)
  invalid.pointAt(-1)
  invalid.release()
  assert.deepEqual(invalid.events, [])
  const cancelled = fixture(true)
  cancelled.pointAt(1)
  cancelled.view.escape({ key:'Escape' })
  cancelled.release()
  assert.deepEqual(cancelled.events, [])
})

test('precision still commits once when the indicated destination is valid', () => {
  const gesture = fixture(true)
  gesture.pointAt(2)
  gesture.release()
  assert.deepEqual(gesture.events, [['move', { sourceId:'weight', sectionId:'right', beforeItemId:null }]])
})
