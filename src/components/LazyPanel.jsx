'use client';
import React, { lazy, Suspense } from 'react';

/** İlk kullanımda yüklenen parça. Yükleme hatası uygulama kabuğuna taşınmaz; yalnız bu parça hata gösterir. */
export default class LazyPanel extends React.Component {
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
    const { className, errorClassName, fallback = null, errorTitle, panelProps } = this.props;
    return <div ref={this.root} className={className} tabIndex={-1}>
      {failed ? <div className={errorClassName}>
      <span role="alert">{errorTitle}.</span>
      <button type="button" className="btn sm" onClick={this.retry}>Yeniden dene</button>
      <button type="button" className="btn sm" onClick={() => window.location.reload()}>Sayfayı yenile</button>
      </div> : <Suspense fallback={fallback}><Panel {...panelProps} /></Suspense>}
    </div>;
  }
}
