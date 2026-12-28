# Asking again after a refused restore

**Status:** approved by Tim 2026-12-28 (PR #110).

**Tier:** T3, because restoring hands over a pair link. No wire change, no new
message, nothing stored.

## Problem

You restore a device with the recovery phrase and tap "Don't allow" on the other
one, by mistake for example. Trying again from the same device does nothing: the
other device shows no request, and the wait ends after 110 seconds.

The restore channel of the first try stays open, and `src/restore.js` cannot open
a second one on the same connection. The same code is used after a try that ran
out of time. It works again once the two devices reconnect.

Reproduced with a test that asks twice: the second request never arrives.

## Change

In `src/restore.js`, on both sides:

- A restore channel that is still open is used again for the next try.
- Each connection registers `mux.pair` for the topic, so a channel the other side
  opened too early is answered later.
- A finished try no longer reacts to messages.

The checks do not change: every try gets a fresh nonce, a signature and a tap on
the other device.

## Test

`a refused restore can be asked again from the same device` in
`test/devices.test.js`: fails today, passes with the change. All unit tests pass
(97, 2 skipped). Before merging the build: refuse and ask again between the TCL
and a desktop.

## Compatibility

Nothing new goes over the wire. The second try is the same `ask` message on the
open channel. Tested with today's `restore.js` on the device that allows: asking
again works when only the asking device has the change.

## Rollback

Revert the commit. Nothing is stored.
