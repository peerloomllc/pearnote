import ExpoModulesCore

// Hands the notes made with Siri ("Make a note in PearNote") to the app.
// The intent itself is in the app target (plugins/with-ios-siri-note.js),
// where iOS finds App Shortcuts. It keeps each note's text in UserDefaults
// and posts PearNoteSiriNote; this module gives the texts to JavaScript and
// clears them, so they sit there only until the app has started.
public class SiriNoteModule: Module {
  private var observer: NSObjectProtocol?

  public func definition() -> ModuleDefinition {
    Name("SiriNote")
    Events("onNote")

    Function("take") { () -> [String] in
      let list = UserDefaults.standard.stringArray(forKey: "pearnote.siriNotes") ?? []
      UserDefaults.standard.removeObject(forKey: "pearnote.siriNotes")
      return list
    }

    OnStartObserving {
      self.observer = NotificationCenter.default.addObserver(forName: Notification.Name("PearNoteSiriNote"), object: nil, queue: .main) { [weak self] _ in
        self?.sendEvent("onNote", [:])
      }
    }

    OnStopObserving {
      if let o = self.observer { NotificationCenter.default.removeObserver(o) }
      self.observer = nil
    }
  }
}
