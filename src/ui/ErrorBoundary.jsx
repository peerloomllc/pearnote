// A screen that fails to draw shows this in its place (from PearPetal); without
// it React takes the whole app off the screen. The button starts the app again
// at the notes list.

import { Component } from 'react'

export default class ErrorBoundary extends Component {
  constructor (props) {
    super(props)
    this.state = { error: null }
  }

  static getDerivedStateFromError (error) { return { error } }

  componentDidCatch (error, info) { console.error('[pearnote] a screen failed', error, info && info.componentStack) }

  render () {
    const { error } = this.state
    if (!error) return this.props.children
    const detail = [error.message || String(error), error.stack].filter(Boolean).join('\n').slice(0, 1200)
    return (
      <div className='app'>
        <div className='scroll' style={{ padding: 'calc(var(--pear-safe-top) + 24px) 16px 24px' }}>
          <h2 style={{ textAlign: 'center' }}>This can't be shown</h2>
          <p style={{ textAlign: 'center' }}>Your notes are still here. If it happens again, send us the text below.</p>
          <div className='btn-pair'><button className='btn' onClick={() => this.setState({ error: null })}>Back to your notes</button></div>
          <pre style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontSize: 13, color: 'var(--color-text-secondary)' }}>{detail}</pre>
        </div>
      </div>
    )
  }
}
