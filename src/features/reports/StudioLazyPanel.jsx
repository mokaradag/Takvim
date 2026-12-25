'use client';
import React, { lazy, Suspense } from 'react';
import { Icons } from '../../components/icons.jsx';

/** Bir yükleme hatası, uygulama kabuğuna taşınmaz; yalnız bu sayfa hata gösterir. */
export default class StudioLazyPanel extends React.Component {
  state = { Panel: lazy(this.props.load), failed: false };

  root = React.createRef();

  static getDerivedStateFromError() {
    return { failed: true };
  }

  retry = () => {
    // React.lazy reddedilen yükleme sonucunu da saklar; yeniden denemede yeni bileşen gerekir.
    this.root.current?.focus({ preventScroll: true });
    this.setState({ Panel: lazy(this.props.load), failed: false });
  };

  render() {
    const { Panel, failed } = this.state;
    const { fallback, errorTitle, panelProps } = this.props;
    return <div ref={this.root} className="studio-panel" tabIndex={-1}>
      {failed ? <div className="row studio-loading">
      <span role="alert">{errorTitle}.</span>
      <button type="button" className="btn sm" onClick={this.retry}><Icons.Refresh size={13} aria-hidden="true" /> Yeniden dene</button>
      <button type="button" className="btn sm" onClick={() => window.location.reload()}><Icons.Refresh size={13} aria-hidden="true" /> Sayfayı yenile</button>
      </div> : <Suspense fallback={fallback}><Panel {...panelProps} /></Suspense>}
    </div>;
  }
}
