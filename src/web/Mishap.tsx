import { Component, type ReactNode } from "react";

export class Mishap extends Component<{ children: ReactNode }, { error?: Error }> {
  override state: { error?: Error } = {};

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  override render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <main className="mishap" role="alert">
        <h1>This page broke.</h1>
        <p>Nothing on-chain was affected. {error.message}</p>
        <button className="d-btn d-btn-primary" onClick={() => location.reload()}>Reload</button>
      </main>
    );
  }
}
