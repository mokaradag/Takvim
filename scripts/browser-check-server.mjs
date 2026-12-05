import { createServer, request } from 'node:http';

/** Sunucu çıktısı parçalı gelse de hazırlığı süre ve bellek sınırıyla bekler. */
export function waitForServerReady(server, timeoutMs = 30000, signal) {
  server.stdout.setEncoding('utf8');
  server.stderr.setEncoding('utf8');
  return new Promise((resolve, reject) => {
    let output = '';
    let errors = '';
    const finish = (error) => {
      clearTimeout(timer);
      server.stdout.off('data', onOutput);
      server.stderr.off('data', onErrorOutput);
      server.off('error', onError);
      server.off('exit', onExit);
      signal?.removeEventListener('abort', onAbort);
      if (error) reject(error);
      else resolve(output);
    };
    const onOutput = (chunk) => {
      const text = output + chunk;
      output = text.slice(-8192);
      if (text.includes('Ready in')) finish();
    };
    const onErrorOutput = (chunk) => { errors = (errors + chunk).slice(-8192); };
    const onError = (error) => finish(error);
    const onExit = (code, signal) => finish(new Error(`Sunucu hazır olmadan kapandı (${code ?? signal}): ${errors || output}`));
    const onAbort = () => finish(signal.reason);
    const timer = setTimeout(() => finish(new Error(`Sunucu ${timeoutMs} ms içinde hazır olmadı: ${errors || output}`)), timeoutMs);
    server.stdout.on('data', onOutput);
    server.stderr.on('data', onErrorOutput);
    server.once('error', onError);
    server.once('exit', onExit);
    signal?.addEventListener('abort', onAbort, { once: true });
    if (signal?.aborted) onAbort();
  });
}

/** Başarıda ve hatada sunucunun kapanmasını bekler; yanıt vermezse sonlandırır. */
export async function stopServer(server) {
  if (server.exitCode != null || server.signalCode != null) return;
  await new Promise((resolve, reject) => {
    const finish = (error) => {
      clearTimeout(force);
      clearTimeout(deadline);
      server.off('close', onClose);
      if (error) reject(error);
      else resolve();
    };
    const onClose = () => finish();
    const force = setTimeout(() => server.kill('SIGKILL'), 2000);
    const deadline = setTimeout(() => finish(new Error('Sınama sunucusu kapatılamadı.')), 5000);
    server.once('close', onClose);
    server.kill('SIGTERM');
  });
}

/** Kabulde Nginx gibi yalnızca derlemeye ait yol önekini yerel Next sunucusundan önce kaldırır. */
export async function startPrefixRelay(adres, onEk, port) {
  const hedef = new URL(adres);
  const relay = createServer((istek, yanit) => {
    const yol = istek.url || '/';
    const sorgu = yol.indexOf('?');
    const konum = sorgu < 0 ? yol : yol.slice(0, sorgu);
    if (konum === onEk) {
      yanit.writeHead(308, { Location: onEk + '/' + (sorgu < 0 ? '' : yol.slice(sorgu)) }).end();
      return;
    }
    if (!konum.startsWith(onEk + '/')) {
      yanit.writeHead(404).end();
      return;
    }
    const baglanti = request({ hostname: '127.0.0.1', port: hedef.port, path: yol.slice(onEk.length),
      method: istek.method, headers: istek.headers }, (gelen) => {
      yanit.writeHead(gelen.statusCode, gelen.headers);
      gelen.pipe(yanit);
      // Yukarı akış yanıtı yarıda kesilirse kabul koşucusu çökmez; bağlantı kapanır.
      gelen.on('error', () => yanit.destroy());
    });
    baglanti.on('error', () => {
      if (!yanit.headersSent) yanit.writeHead(502);
      yanit.end();
    });
    yanit.on('close', () => baglanti.destroy());
    istek.pipe(baglanti);
  });
  await new Promise((resolve, reject) => {
    relay.once('error', reject);
    relay.listen(port, '127.0.0.1', resolve);
  });
  return {
    origin: `http://127.0.0.1:${relay.address().port}`,
    close: () => new Promise((resolve, reject) => relay.close((error) => error ? reject(error) : resolve()))
  };
}


/** Tarayıcının yerel kabul kökeni dışındaki ağ isteklerini iletmeden reddeder. */
export async function startAcceptanceDenyProxy() {
  const proxy = createServer((_istek, yanit) => {
    yanit.writeHead(403, { Connection: 'close' });
    yanit.end();
  });
  proxy.on('connect', (_istek, socket) => socket.destroy());
  await new Promise((resolve, reject) => {
    proxy.once('error', reject);
    proxy.listen(0, '127.0.0.1', resolve);
  });
  return {
    origin: `http://127.0.0.1:${proxy.address().port}`,
    close: () => new Promise((resolve, reject) => proxy.close((error) => error ? reject(error) : resolve()))
  };
}
