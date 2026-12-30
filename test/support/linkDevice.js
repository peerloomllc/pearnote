// `device` opens the code of `old` and the person taps Link on `old`. `args`
// go to device:consumePairLink; without a `url` in them a new code is made.

async function linkDevice (old, device, args = {}) {
  const url = args.url || (await old.call('device:startPairing')).url
  let done = false
  const joined = device.call('device:consumePairLink', { ...args, url, phoneName: 'Tablet' }).finally(() => { done = true })
  joined.catch(() => {})
  let ask = null
  while (!ask && !done) {
    await new Promise((resolve) => setTimeout(resolve, 100))
    ask = (await old.call('device:pairingStatus')).confirm
  }
  if (ask) await old.call('device:answerPairing', { id: ask.id, yes: true })
  const r = await joined
  if (!ask) throw new Error('linked without asking')
  return r
}

module.exports = { linkDevice }
