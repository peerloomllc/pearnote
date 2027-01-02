const test = require('node:test')
const assert = require('node:assert/strict')
const { nextZoomLevel, STEP, MIN, MAX } = require('../desktop/zoom')

const key = (k, extra = {}) => ({ type: 'keyDown', control: true, alt: false, meta: false, key: k, ...extra })

test('Ctrl with +, =, -, _ and 0 adjusts or resets zoom level', () => {
  assert.equal(nextZoomLevel(key('='), 0), STEP)
  assert.equal(nextZoomLevel(key('+'), 0), STEP)
  assert.equal(nextZoomLevel(key('-'), 0), -STEP)
  assert.equal(nextZoomLevel(key('_'), 0), -STEP)
  assert.equal(nextZoomLevel(key('0'), 2), 0)
  assert.equal(nextZoomLevel(key('0'), -1.5), 0)
})

test('zoom level clamps to MIN and MAX', () => {
  assert.equal(nextZoomLevel(key('+'), MAX), MAX)
  assert.equal(nextZoomLevel(key('='), MAX - 0.1), MAX)
  assert.equal(nextZoomLevel(key('-'), MIN), MIN)
  assert.equal(nextZoomLevel(key('_'), MIN + 0.1), MIN)
})

test('ignores keyUp, non-Ctrl, Alt, Meta and unrelated keys', () => {
  assert.equal(nextZoomLevel(key('=', { type: 'keyUp' }), 0), null)
  assert.equal(nextZoomLevel(key('=', { control: false }), 0), null)
  assert.equal(nextZoomLevel(key('=', { alt: true }), 0), null)
  assert.equal(nextZoomLevel(key('=', { meta: true }), 0), null)
  assert.equal(nextZoomLevel(key('a'), 0), null)
  assert.equal(nextZoomLevel(null, 0), null)
})
