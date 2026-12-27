import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
const manifest = JSON.parse(read('extension/manifest.json'))

function browserMock(name, sendNativeMessage) {
  const calls = {}
  const event = (key) => ({ addListener: listener => { calls[key] = listener } })
  const api = {
    runtime: { onInstalled: event('install'), sendNativeMessage },
    contextMenus: {
      create: value => { calls.menu = structuredClone(value) },
      onClicked: event('click'),
    },
    action: {
      setBadgeBackgroundColor() {},
      setBadgeText({ text }) { calls.badge = text },
      setTitle({ title }) { calls.title = title },
    },
  }
  runInNewContext(read('extension/menu.js'), { [name]: api })
  calls.install()
  return calls
}

test('la extensión pide solo el menú y el host local y fija su identidad', () => {
  assert.deepEqual(manifest.permissions, ['contextMenus', 'nativeMessaging'])
  assert.equal(manifest.host_permissions, undefined)
  assert.equal(manifest.content_scripts, undefined)
  const key = Buffer.from(manifest.key, 'base64')
  const digest = createHash('sha256').update(key).digest('hex').slice(0, 32)
  const id = digest.replace(/./g, c => String.fromCharCode(97 + parseInt(c, 16)))
  for (const file of ['host.rs', 'register.ps1']) {
    assert.ok(read(file).includes('chrome-extension://' + id + '/'))
    assert.ok(read(file).includes('texto@verystickynotes.sebargith.dev'))
  }
})

for (const api of ['chrome', 'browser']) {
  test(api + ' entrega únicamente la selección y conserva espacios y caracteres Unicode', async () => {
    const sent = []
    const calls = browserMock(api, async (...args) => {
      sent.push(structuredClone(args))
      return { ok: true }
    })
    assert.deepEqual(calls.menu.contexts, ['selection'])
    assert.equal(calls.menu.title, 'Enviar a mi celular')
    const menuItemId = calls.menu.id
    const selectionText = '  ¡Prueba!\n🦀 <b>texto</b>  '
    await calls.click({ menuItemId: 'otro', selectionText })
    await calls.click({ menuItemId, selectionText: '   ' })
    await calls.click({ menuItemId, selectionText, pageUrl: 'https://example.invalid/' })
    assert.deepEqual(sent, [['dev.sebargith.verystickynotes', { text: selectionText }]])
    assert.equal(calls.badge, '✓')
    assert.ok(!calls.title.includes(selectionText))
  })
}

test('un rechazo o la falta del host dejan un aviso genérico, sin el texto ni el error', async () => {
  for (const reply of [() => ({ ok: false }), () => Promise.reject(Error('privado'))]) {
    const calls = browserMock('chrome', reply)
    await calls.click({ menuItemId: calls.menu.id, selectionText: 'privado' })
    assert.equal(calls.badge, '!')
    assert.ok(!calls.title.includes('privado'))
  }
})
