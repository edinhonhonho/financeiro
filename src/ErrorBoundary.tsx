import { Component, type ErrorInfo, type ReactNode } from 'react';

/**
 * Evita a "tela em branco": se algo der erro ao desenhar o app (por exemplo, por
 * causa de um dado inesperado na conta), mostra o motivo e opções de recuperação
 * em vez de deixar a página vazia.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  declare props: { children: ReactNode };
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Erro ao desenhar o app:', error, info.componentStack);
  }

  private reload = () => window.location.reload();

  private resetLocal = async () => {
    try {
      // Cópia local (cache offline, preferências) pode estar com algo inesperado.
      Object.keys(localStorage).filter(k => k.startsWith('financeiro:')).forEach(k => localStorage.removeItem(k));
    } catch { /* sem armazenamento */ }
    try {
      const regs = await navigator.serviceWorker?.getRegistrations?.();
      await Promise.all((regs ?? []).map(r => r.unregister()));
      const keys = await caches?.keys?.();
      await Promise.all((keys ?? []).map(k => caches.delete(k)));
    } catch { /* ignore */ }
    window.location.reload();
  };

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24, fontFamily: 'system-ui, sans-serif', background: '#F6F4FD', color: '#2B2750' }}>
        <div style={{ maxWidth: 420, width: '100%', textAlign: 'center' }}>
          <h1 style={{ fontSize: 22, fontWeight: 500, margin: '0 0 8px' }}>Algo deu errado ao abrir o app</h1>
          <p style={{ fontSize: 14, margin: '0 0 16px', color: '#6B6890' }}>
            Seus dados estão guardados e não foram perdidos. Tente recarregar; se continuar, limpe a cópia local e entre de novo.
          </p>
          <pre style={{ textAlign: 'left', fontSize: 11, background: '#fff', padding: 12, borderRadius: 12, overflow: 'auto', maxHeight: 140, margin: '0 0 16px', whiteSpace: 'pre-wrap' }}>
            {String(this.state.error.message || this.state.error)}
          </pre>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap' }}>
            <button onClick={this.reload} style={{ height: 44, padding: '0 22px', borderRadius: 999, border: 'none', background: '#6C5CE7', color: '#fff', fontSize: 14, fontWeight: 500, cursor: 'pointer' }}>Recarregar</button>
            <button onClick={this.resetLocal} style={{ height: 44, padding: '0 22px', borderRadius: 999, border: '1px solid #cfcbe8', background: 'transparent', color: '#2B2750', fontSize: 14, cursor: 'pointer' }}>Limpar cópia local</button>
          </div>
        </div>
      </div>
    );
  }
}
