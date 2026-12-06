import assert from 'node:assert/strict'
import test from 'node:test'
import { saveFlexBackup } from '../utils/laudosFlexBackup.ts'

const originalName = 'ATENDIMENTO.DLL'
const original = Uint8Array.of(0, 13, 10, 127, 128, 255)
const now = new Date('2026-12-05T16:32:41.237Z')
const name = id => `ATENDIMENTO-backup-2026-12-05T16-32-41-237Z-${id}.bkp`

function fixture({ failClose = false } = {}) {
  const files = new Map([[originalName, original.slice()]])
  const writes = []
  const folder = {
    async getFileHandle(file, { create = false } = {}) {
      if (!files.has(file) && !create) throw new DOMException('Missing', 'NotFoundError')
      if (!files.has(file)) files.set(file, new Uint8Array())
      return {
        async createWritable() {
          writes.push(file)
          let contents
          return {
            async write(value) { contents = value.slice() },
            async close() {
              if (failClose) throw new DOMException('Cannot close', 'NotAllowedError')
              files.set(file, contents)
            },
            async abort() { contents = undefined }
          }
        }
      }
    }
  }
  return { files, writes, folder }
}

test('grava os bytes da DLL em nomes distintos, preservando original e backups anteriores', async () => {
  const { files, writes, folder } = fixture()
  const previous = Uint8Array.of(89)
  files.set(name('existing'), previous)
  const names = ['existing', 'first', 'second']
  const uniqueId = () => names.shift()
  assert.equal(await saveFlexBackup(folder, originalName, original, { now, uniqueId }), name('first'))
  assert.equal(await saveFlexBackup(folder, originalName, original, { now, uniqueId }), name('second'))
  assert.deepEqual(files.get(originalName), original)
  assert.deepEqual(files.get(name('existing')), previous)
  assert.deepEqual(files.get(name('first')), original)
  assert.deepEqual(files.get(name('second')), original)
  assert.deepEqual(writes, [name('first'), name('second')])
})

test('recusa sucesso quando o fechamento do backup falha', async () => {
  const { files, folder } = fixture({ failClose: true })
  await assert.rejects(saveFlexBackup(folder, originalName, original, { now, uniqueId: () => 'bad' }), { name: 'NotAllowedError' })
  assert.deepEqual(files.get(originalName), original)
})

test('erro de permissão na consulta não vira tentativa de sobrescrever', async () => {
  const folder = {
    getFileHandle(_name, options) {
      assert.equal(options, undefined)
      throw new DOMException('Denied', 'NotAllowedError')
    }
  }
  await assert.rejects(saveFlexBackup(folder, originalName, original, { now, uniqueId: () => 'denied' }), { name: 'NotAllowedError' })
})

test('cancelar antes de fechar impede a confirmação e limpa somente o backup vazio', async () => {
  const controller = new AbortController()
  const created = name('cancelled')
  const removed = []
  const handle = {
    isSameEntry: async other => other === handle,
    getFile: async () => ({ size: 0 }),
    createWritable: async () => ({
      write: async () => { controller.abort() },
      close: async () => assert.fail('Backup cancelado não deve ser fechado'),
      abort: async () => {}
    })
  }
  let exists = false
  const folder = {
    async getFileHandle(candidate, { create = false } = {}) {
      assert.equal(candidate, created)
      if (create) exists = true
      if (!exists) throw new DOMException('Missing', 'NotFoundError')
      return handle
    },
    async removeEntry(candidate) { removed.push(candidate) }
  }
  await assert.rejects(saveFlexBackup(folder, originalName, original, {
    now, uniqueId: () => 'cancelled', signal: controller.signal
  }), { name: 'AbortError' })
  assert.deepEqual(removed, [created])
})
