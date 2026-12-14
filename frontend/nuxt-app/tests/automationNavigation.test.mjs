import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const library = readFileSync(new URL('../pages/biblioteca/index.vue', import.meta.url), 'utf8')
const sectionsSource = library.match(/const moduleSections:[^=]+ = (\[[\s\S]*?\n\])/)[1]
const sections = new Function(`return (${sectionsSource})`)()
const canOpenSource = library.match(/function canOpenCard\(card: LibraryCard\) \{([\s\S]*?)\n\}/)[1]

test('Automações aparece somente em Configurações, com acesso de administrador', () => {
  const matches = sections.flatMap(section => section.cards.filter(card => card.nuxtPath === '/automacoes').map(card => ({ section, card })))
  assert.equal(matches.length, 1)
  const { section, card } = matches[0]
  assert.equal(section.id, 'configuracoes')
  assert.equal(card.title, 'Automações')
  assert.equal(card.adminOnly, true)
  for (const isAdmin of [false, true]) {
    const canOpen = new Function('auth', 'card', canOpenSource)
    assert.equal(canOpen({ isAdmin, can: () => true }, card), isAdmin)
  }
})

test('sidebar não oferece entrada de Automações mesmo para administrador', () => {
  const source = readFileSync(new URL('../composables/useAppMenu.ts', import.meta.url), 'utf8')
  const body = source.match(/export function useAppMenu\(\): AppMenuItem\[\] \{([\s\S]*?)\n\}/)[1]
  const menu = new Function('useAuthStore', body)(() => ({ isAdmin: true, can: () => true }))
  assert.equal(menu.some(item => item.path.startsWith('/automacoes')), false)
  assert.equal(menu.some(item => item.path === '/biblioteca'), true)
})
