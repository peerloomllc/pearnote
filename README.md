# 🍐📝 PearNote

**Private notes for Android, iOS and desktop.**

PearNote is a notes app for quick writing: many small notes, fast search, checklists and tags. Your notes stay on your own phones and computers and go straight between them. There is no account, no server and no ads. Share a single note with someone only if you want to.

Part of the [PeerLoom](https://peerloomllc.com) suite of account-free, peer-to-peer apps.

---

## Download

- **Android:** [Zapstore](https://zapstore.dev/apps/com.peerloom.pearnote) or the APK from [GitHub Releases](../../releases)
- **Windows, macOS and Linux:** [GitHub Releases](../../releases)
- **Google Play:** in early testing. [Join the tester list](https://groups.google.com/g/pearnote-testers) with the Google account you use on the Play Store
- **iOS:** coming soon

The Windows installer is not code-signed, so Windows shows "Windows protected your PC" the first time you run it. Click **More info**, then **Run anyway**.

---

## Features

- **Write fast** - a new note in one tap; the first line is the title
- **Formatting** - headings, bold, italic, lists, checklists, links, code and quotes, with Markdown typing shortcuts and pasted Markdown
- **Find anything** - search every note as you type, pin notes to the top and sort them with coloured tags
- **Pictures** - add pictures to a note
- **Links between notes** - type `[[` to link another note, and each note shows the notes that link to it
- **All your devices** - link your other phones and computers and your notes stay in step
- **Recovery phrase** - 12 words bring your notes back on a new device
- **Share one note** - send a single-use link so someone can read or edit one note. You can change what they can do, remove them or stop sharing any time
- **Version history** - look back at earlier versions of a note and restore one
- **Trash** - deleted notes wait 30 days before they are gone
- **Your notes are yours** - export every note as Markdown files, and import Markdown notes from other apps such as Obsidian, Joplin or Bear
- **Desktop extras** - keep syncing from the tray when the window is closed, start with the computer and open invite links straight from the browser
- **Light and dark** - follows your phone or computer, or pick one
- **No accounts** - your identity is a key pair made on your device, not an email or phone number

---

## How It Works

PearNote uses **peer-to-peer technology** built on [Hypercore Protocol](https://hypercore-protocol.org) to sync directly between your own devices and the people you share a note with.

### No servers
PearNote has no central server. Your notes are not stored with PeerLoom or anyone else.

### Separate stores for separate people
- Your **notebook** syncs only between your own devices.
- Each **shared note** moves into a store of its own, so the people you share it with get that one note and nothing else.
- When you remove someone from a note, or remove one of your devices, PearNote moves the note to new keys, so the removed device gets nothing new.

### How sync works
When devices are online at the same time, on the same Wi-Fi or anywhere on the internet, they find each other through a distributed hash table (DHT), much like BitTorrent, and sync directly. If two devices cannot reach each other directly, a PeerLoom relay passes on the encrypted data. The relay cannot read it. You can turn this off with "Connect anywhere" in Settings > Connection.

### Optional PeerLoom Seeder
If you run a [PeerLoom Seeder](https://github.com/peerloomllc/peerloom-seeder) on a computer you trust, it keeps an encrypted copy so your notes reach your other devices while one is off, and your 12 words can bring them back even when no other device is online. It is off unless you set it up.

### Encrypted and signed
All sync traffic is encrypted, and every change is signed by the device that made it, so nobody can forge changes to your notes.

### Invites
You share a note by a one-time link or QR code. Invites last 24 hours and work once.

---

## Privacy

- No accounts or sign-up
- No analytics, tracking or telemetry
- No ads and no third-party SDKs
- All sync traffic is encrypted end to end
- Your notes stay on your own devices and the devices of people you share a note with

---

## Permissions

- **Camera** - only to scan a QR code when you link a device or open a shared note. Nothing is recorded or sent.
- **Photos** - only the pictures you choose to add to a note or use as your profile photo.
- **Local network (iPhone)** - to find your own devices on the same Wi-Fi.
- **Network** - only for peer-to-peer connections to your own devices and the people you share with, plus the relay when devices cannot connect directly.

---

## Known Limitations

- **Devices sync when they are online at the same time**, unless a PeerLoom Seeder is running. You can always read and write your notes offline.
- **iOS pauses apps in the background**, so on an iPhone sync happens while PearNote is open.
- **No web version** - there is no server to show one.

---

## Feedback & Bug Reports

Please open an [issue](../../issues) on GitHub. Include your platform (Android, iOS, Windows, macOS or Linux), its version and what happened. For anything sensitive, email [peerloomllc@proton.me](mailto:peerloomllc@proton.me?subject=[PearNote]).

---

## For developers

Building, testing and how the code is laid out: see [CLAUDE.md](CLAUDE.md). Design rules are in [DESIGN.md](DESIGN.md), the data format in [proposals/](proposals) and past decisions in [DECISIONS.md](DECISIONS.md).

---

## License

[MIT](LICENSE) © 2026 PeerLoom LLC
