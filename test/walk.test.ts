import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

test('пути к экранам в прототипе: только известные шаги', () => {
  const steps = JSON.parse(readFileSync(new URL('../config/walk.json', import.meta.url), 'utf8')) as Record<string, [string, unknown][]>
  assert.ok(Object.keys(steps).length > 100)
  for (const [id, list] of Object.entries(steps)) for (const [op, arg] of list) {
    assert.match(op, /^(go|nav|click|css|fill|more|item|login|wait)$/, id)
    assert.equal(typeof arg, op === 'css' || op === 'fill' ? 'object' : op === 'wait' || op === 'more' ? 'number' : 'string', id)
  }
})
