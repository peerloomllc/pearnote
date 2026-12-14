# PearNote

Private notes on all your phones and computers. No account, no server, no
ads and no tracking. Share a note only if you want to.

Planning stage. See `PLAN.md`.

## Desktop

The desktop app is Electron (`desktop/`), running the same worklet and UI as
the phones. Install it once with `npm install --prefix desktop`, then
`npm run desktop` builds the UI and worklet and opens it, with data in
`~/.pearnote-dev` (`PEARNOTE_DATA` to change). The recovery phrase is kept
in Electron's folder, encrypted with the system keystore where there is one.
