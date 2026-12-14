// Invite links to a shared note (https://peerloomllc.com/note/join#... and
// pearnote://join#...) are not pages. app/index.tsx reads them through
// Linking and hands them to the UI. Left to the router, a link that arrives
// while the app runs is an unknown page, so +not-found redirects to / and
// remounts the shell, which reloads the WebView and loses the join sheet.
// While running, returning nothing makes the router ignore the link; at
// launch it must return a path, so it starts at /.
export function redirectSystemPath ({ path, initial }: { path: string, initial: boolean }) {
  if (/^(https:\/\/peerloomllc\.com\/note\/join|pearnote:\/\/join)/i.test(path) || /^\/?(note\/)?join([#?/]|$)/.test(path)) {
    return initial ? '/' : null
  }
  return path
}
