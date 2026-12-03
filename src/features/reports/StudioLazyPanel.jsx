'use client';
import React, { lazy, Suspense } from 'react';

/** Bir yükleme hatası, Stüdyonun çevresindeki sekme ve aşama gezinmesine taşınmaz. */
export default class StudioLazyPanel extends React.Component {
  state = { Panel: lazy(this.props.load), failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  retry = () => {
    // React.lazy reddedilen yükleme sonucunu da saklar; yeniden denemede yeni bileşen gerekir.
    this.setState({ Panel: lazy(this.props.load), failed: false });
  };

  render() {
    const { Panel, failed } = this.state;
    const { fallback, errorTitle, panelProps } = this.props;
    if (failed) return <div className="row ers-loading">
      <span role="alert">{errorTitle}.</span>
      <button type="button" className="btn sm" onClick={this.retry}>Yeniden dene</button>
      <button type="button" className="btn sm" onClick={() => window.location.reload()}>Sayfayı yenile</button>
    </div>;
    return <Suspense fallback={fallback}><Panel {...panelProps} /></Suspense>;
  }
}
