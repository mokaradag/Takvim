'use client';
import React, { useEffect, useState } from 'react';

/** İstenen parçalar. İnen parça yeniden açılınca yer tutucu göstermeden çizilir; inemeyen parça yeniden istenebilir. */
const parts = new WeakMap();

function request(load) {
  if (parts.has(load)) return parts.get(load);
  const part = {};
  part.arrival = load().then((module) => { part.Panel = module.default; }, (error) => { parts.delete(load); throw error; });
  parts.set(load, part);
  return part;
}

/** Parçayı açılmadan indirir. Hata, parça açılınca gösterilir. */
export const prepareLazyPanel = (load) => { request(load).arrival.catch(() => {}); };

/**
 * Parçayı ister ve gelince çizer. `React.lazy` kullanılmaz: React, `Suspense` yer tutucusundan sonra içeriği en az
 * 300 ms bekletir; parça çoktan inmiş olsa da her açılış gecikirdi.
 */
function Loaded({ load, fallback, panelProps }) {
  const [{ Panel, failure }, setPart] = useState(() => ({ Panel: parts.get(load)?.Panel }));
  useEffect(() => {
    if (Panel) return undefined;
    let current = true;
    const part = request(load);
    part.arrival.then(() => { if (current) setPart({ Panel: part.Panel }); }, (error) => { if (current) setPart({ failure: error }); });
    return () => { current = false; };
  }, [load, Panel]);
  // Dıştaki sınır yakalar ve "Yeniden dene" gösterir.
  if (failure) throw failure;
  return Panel ? <Panel {...panelProps} /> : fallback;
}

/** İlk kullanımda yüklenen parça. Yükleme hatası uygulama kabuğuna taşınmaz; yalnız bu parça hata gösterir. */
export default class LazyPanel extends React.Component {
  state = { failed: false };

  root = React.createRef();

  static getDerivedStateFromError() {
    return { failed: true };
  }

  retry = () => {
    this.root.current?.focus({ preventScroll: true });
    this.setState({ failed: false });
  };

  render() {
    const { failed } = this.state;
    const { load, className, errorClassName, fallback = null, errorTitle, panelProps } = this.props;
    return <div ref={this.root} className={className} tabIndex={-1}>
      {failed ? <div className={errorClassName}>
      <span role="alert">{errorTitle}.</span>
      <button type="button" className="btn sm" onClick={this.retry}>Yeniden dene</button>
      <button type="button" className="btn sm" onClick={() => window.location.reload()}>Sayfayı yenile</button>
      </div> : <Loaded load={load} fallback={fallback} panelProps={panelProps} />}
    </div>;
  }
}
