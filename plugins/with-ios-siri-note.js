// Expo config plugin: "Make a note in PearNote" with Siri.
//
// Adds an App Intent and its App Shortcut phrases to AppDelegate.swift, so
// they are in the app target, where iOS reads App Shortcuts from (an intent
// in a pod is not found). Siri asks what the note should say, the app opens
// and modules/siri-note hands the text to the page, which saves it as a new
// note. Apple does not let a phrase carry free text, so the text is asked for.
// No entitlement is needed for App Intents. Siri hears "Pear Note" as two
// words, so Info.plist names the app that way too (INAlternativeAppNames).

const { withAppDelegate, withInfoPlist } = require('expo/config-plugins')

const MARKER = '// with-ios-siri-note'

const CODE = `
${MARKER}
@available(iOS 16.0, *)
struct MakeNoteIntent: AppIntent {
  static var title: LocalizedStringResource = "Make a note"
  static var description = IntentDescription("Make a new note in PearNote.")
  static var openAppWhenRun: Bool = true

  @Parameter(title: "Note", requestValueDialog: IntentDialog("What should the note say?"))
  var text: String

  @MainActor
  func perform() async throws -> some IntentResult {
    var list = UserDefaults.standard.stringArray(forKey: "pearnote.siriNotes") ?? []
    list.append(text)
    UserDefaults.standard.set(list, forKey: "pearnote.siriNotes")
    NotificationCenter.default.post(name: Notification.Name("PearNoteSiriNote"), object: nil)
    return .result()
  }
}

@available(iOS 16.0, *)
struct PearNoteShortcuts: AppShortcutsProvider {
  static var appShortcuts: [AppShortcut] {
    AppShortcut(
      intent: MakeNoteIntent(),
      phrases: [
        "Make a note in \\(.applicationName)",
        "New note in \\(.applicationName)",
        "Add a note to \\(.applicationName)"
      ],
      shortTitle: "Make a note",
      systemImageName: "square.and.pencil"
    )
  }
}
`

module.exports = function withIosSiriNote (config) {
  config = withInfoPlist(config, (c) => {
    c.modResults.CFBundleSpokenName = 'Pear Note'
    c.modResults.INAlternativeAppNames = [{ INAlternativeAppName: 'Pear Note' }, { INAlternativeAppName: 'Pear Notes' }]
    return c
  })
  return withAppDelegate(config, (c) => {
    let src = c.modResults.contents
    if (c.modResults.language !== 'swift') throw new Error('with-ios-siri-note: AppDelegate is not Swift')
    if (src.includes(MARKER)) return c
    if (!src.includes('import AppIntents')) src = 'import AppIntents\n' + src
    c.modResults.contents = src + CODE
    return c
  })
}
