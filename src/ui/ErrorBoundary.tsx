// Isole une zone de l'UI : une erreur de rendu n'efface plus toute la fenêtre.

import { Component, type ErrorInfo, type ReactNode } from 'react'

interface State {
  error: Error | null
}

export class ErrorBoundary extends Component<{ children: ReactNode; name: string }, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`[ui:${this.props.name}] ${error.message}`, info.componentStack)
  }

  render() {
    if (!this.state.error) return this.props.children
    return (
      <div className="error-box">
        {this.props.name} — {this.state.error.message}
        <button className="mini" onClick={() => this.setState({ error: null })} title="Réessayer">
          ↻
        </button>
      </div>
    )
  }
}
