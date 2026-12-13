import { Redirect } from 'expo-router'

// Any unmatched route redirects to the shell, so expo-router never shows an
// "Unmatched Route" page.
export default function NotFound () {
  return <Redirect href='/' />
}
