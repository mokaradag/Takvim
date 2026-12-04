import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { registerServerOnlyShim } from './helpers/serverOnlyShim.mjs';
registerServerOnlyShim();
const { sendSmtpMail, verifySmtpConnection } = await import('../src/server/mail/smtpClient.js');

async function withSmtpServer(mode, run) {
  const sockets = new Set();
  const commands = [];
  const postStartTlsChunks = [];
  let observeConnection, observeTls, observeQuit, acknowledgeQuit;
  const connected = new Promise((resolve) => { observeConnection = resolve; });
  const tlsStarted = new Promise((resolve) => { observeTls = resolve; });
  const quitReceived = new Promise((resolve) => { observeQuit = resolve; });
  const server = net.createServer((socket) => {
    sockets.add(socket);
    observeConnection();
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {});
    let buffer = '';
    let data = false;
    if (mode !== 'stallGreeting') setImmediate(() => socket.write('220 test SMTP\r\n'));
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      let split;
      while ((split = buffer.indexOf('\r\n')) >= 0) {
        const line = buffer.slice(0, split);
        buffer = buffer.slice(split + 2);
        if (data) {
          if (line !== '.') continue;
          data = false;
          if (mode === 'disconnectAfterData') { socket.destroy(); return; }
          socket.write(mode === 'rejectData' ? '554 rejected\r\n' : '250 queued\r\n');
          continue;
        }
        commands.push(line);
        if (line.startsWith('EHLO')) socket.write('250 test\r\n');
        else if (line === 'STARTTLS') {
          socket.write('220 start TLS\r\n');
          socket.removeAllListeners('data');
          socket.on('data', (rawChunk) => {
            postStartTlsChunks.push(Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk));
            observeTls();
          });
          return;
        }
        else if (line.startsWith('MAIL FROM')) {
          if (mode === 'resetBeforeData') { socket.resetAndDestroy(); return; }
          const code = mode === 'rejectSender' ? 550 : mode === 'closeService' ? 421 : 250;
          socket.write(`${code} sender\r\n`);
        }
        else if (line.startsWith('RCPT TO')) {
          if (mode === 'resetRecipient') { socket.resetAndDestroy(); return; }
          if (mode === 'partialRejection' && line.includes('permanent')) socket.write('550 no mailbox\r\n');
          else if (mode === 'mixedRejections') socket.write(line.includes('temporary') ? '450 try again\r\n' : '550 no mailbox\r\n');
          else if (mode !== 'stallRecipient') socket.write(mode === 'rejectRecipient' ? '550 no mailbox\r\n' : '250 recipient\r\n');
        }
        else if (line === 'DATA') { data = true; socket.write('354 send data\r\n'); }
        else if (line === 'QUIT') {
          acknowledgeQuit = () => socket.end('221 bye\r\n');
          observeQuit();
          if (mode !== 'stallQuit') acknowledgeQuit();
        }
      }
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    await run({ config: {
      host: '127.0.0.1', port: server.address().port, timeoutMs: 20000,
      from: 'sender@example.internal', fromName: 'MERGEN', useStartTls: mode === 'stallTls',
      rejectUnauthorized: false, username: '', password: ''
    }, commands, postStartTlsChunks, connected, tlsStarted, quitReceived, acknowledgeQuit: () => acknowledgeQuit() });
  } finally {
    for (const socket of sockets) socket.destroy();
    await new Promise((resolve) => server.close(resolve));
  }
}
const message = { to: ['user@example.internal'], subject: 'Takvim', text: 'Görev' };

for (const [mode, uncertain] of [['rejectRecipient', false], ['rejectData', false], ['disconnectAfterData', true]]) {
  test(`SMTP ${mode} sonucunda teslimat belirsizliği doğru taşınır`, async () => {
    await withSmtpServer(mode, async ({ config }) => {
      await assert.rejects(sendSmtpMail(config, message), (error) => error.deliveryMayHaveEscaped === uncertain);
    });
  });
}

async function withinWatchdog(operation) {
  let timer;
  try {
    return await Promise.race([operation, new Promise((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('SMTP sınaması beklenen aşamaya ulaşmadı.')), 5000);
    })]);
  } finally {
    clearTimeout(timer);
  }
}

for (const mode of ['stallGreeting', 'stallTls']) {
  test(`SMTP ${mode} süre sınırında bağlantıyı kapatır`, async () => {
    await withSmtpServer(mode, async ({ config, commands, connected, postStartTlsChunks, tlsStarted }) => {
      const controller = new AbortController();
      const rejected = assert.rejects(sendSmtpMail(config, { ...message, signal: controller.signal }),
        (error) => error.deliveryMayHaveEscaped === false && error.code === 'SMTP_TIMEOUT');
      try {
        await withinWatchdog(Promise.race([mode === 'stallTls' ? tlsStarted : connected,
          rejected.then(() => assert.fail('Beklenen SMTP aşamasından önce bağlantı sonlandı.'))]));
        controller.abort();
        await withinWatchdog(rejected);
        if (mode === 'stallTls') {
          const postStartTls = Buffer.concat(postStartTlsChunks).toString('latin1');
          assert.equal(/(?:^|\r\n)MAIL FROM:<[^>]+>\r\n/.test(postStartTls), false);
        } else {
          assert.ok(!commands.some((line) => line.startsWith('MAIL FROM')));
        }
      } finally {
        controller.abort();
        await rejected.catch(() => {});
      }
    });
  });
}

test('SMTP kabul edilen iletiyi başarı olarak bildirir', async () => {
  await withSmtpServer('success', async ({ config }) => {
    const result = await sendSmtpMail(config, message);
    assert.deepEqual(result.accepted, message.to);
  });
});
test("SMTP yanıtı aşırı sonlandırılmamış ve çok satırlı girdiyi sınırsız biriktirmeden reddeder", async () => {
  const { EventEmitter } = await import('node:events');
  const { createSmtpDialogue, SMTP_REPLY_LIMITS } = await import('../src/server/mail/smtpClient.js');
  for (const multiline of [false, true]) {
    const socket = new EventEmitter(); let destroyed = false; socket.setEncoding = () => {}; socket.destroy = () => { destroyed = true; };
    const dialogue = createSmtpDialogue(socket, 1000), rejected = assert.rejects(dialogue.read(), error => error.code === 'SMTP_SEND_FAILED');
    const chunk = multiline ? '250-x\r\n' : 'x', bound = multiline ? SMTP_REPLY_LIMITS.maxResponseBytes : SMTP_REPLY_LIMITS.maxLineBytes;
    for (let bytes = 0; bytes <= bound && !destroyed; bytes += chunk.length) socket.emit('data', chunk);
    await rejected; assert.equal(destroyed, true); await assert.rejects(dialogue.read(), error => error.code === 'SMTP_SEND_FAILED'); dialogue.dispose();
  }
});

test("SMTP çok satırlı yanıt CRLF ve UTF-8 parçaları dahil her TCP bölünmesinde korunur", async () => {
  const { EventEmitter } = await import('node:events');
  const { createSmtpDialogue } = await import('../src/server/mail/smtpClient.js');
  const reply = '250-test\r\n250-AUTH PLAIN LOGIN\r\n250 sıra\r\n';
  for (let split = 0; split <= reply.length; split += 1) {
    const socket = new EventEmitter(); socket.setEncoding = () => {}; socket.destroy = () => {};
    const dialogue = createSmtpDialogue(socket, 1000), waiting = dialogue.read();
    for (const chunk of [reply.slice(0, split), reply.slice(split)]) socket.emit('data', chunk);
    const response = await waiting; assert.equal(response.code, 250); assert.deepEqual(response.lines, ['250-test', '250-AUTH PLAIN LOGIN', '250 sıra']); dialogue.dispose();
  }
  const socket = new EventEmitter(); socket.setEncoding = () => {}; socket.destroy = () => {};
  const dialogue = createSmtpDialogue(socket, 1000), waiting = dialogue.read();
  for (const character of reply) socket.emit('data', character);
  assert.equal((await waiting).lastLine, '250 sıra'); dialogue.dispose();
});

test('SMTP ağ sıfırlamasını DATA öncesi kesin bağlantı hatası olarak bildirir', async () => {
  await withSmtpServer('resetBeforeData', async ({ config, commands }) => {
    await assert.rejects(sendSmtpMail(config, message),
      (error) => error.deliveryMayHaveEscaped === false && error.code === 'SMTP_CONNECTION_FAILED');
    assert.ok(commands.some((line) => line.startsWith('MAIL FROM')));
    assert.equal(commands.includes('DATA'), false);
  });
});

test('alıcı komutundaki zaman aşımı DATA öncesi ve alıcıya özgü bildirilir', async () => {
  await withSmtpServer('stallRecipient', async ({ config, commands }) => {
    await assert.rejects(sendSmtpMail({ ...config, timeoutMs: 250 }, message),
      (error) => error.code === 'SMTP_TIMEOUT' && error.recipientTimeout && error.deliveryMayHaveEscaped === false);
    assert.ok(commands.some((line) => line.startsWith('RCPT TO')));
    assert.ok(!commands.includes('DATA'));
  });
});

test('QUIT yanıtı gelmeden kesin SMTP kabulü çağırana teslim edilir', async () => {
  await withSmtpServer('stallQuit', async ({ config, quitReceived, acknowledgeQuit }) => {
    const accepted = sendSmtpMail(config, message);
    await withinWatchdog(quitReceived);
    const result = await Promise.race([accepted, new Promise((resolve) => setImmediate(resolve))]);
    assert.deepEqual(result?.accepted, message.to);
    assert.ok(result.acceptedAt instanceof Date);
    acknowledgeQuit();
  });
});

test('sıralı gönderim SMTP oturumunun kapanmasını bekler ve kabul zamanını korur', async () => {
  await withSmtpServer('stallQuit', async ({ config, quitReceived, acknowledgeQuit }) => {
    const accepted = sendSmtpMail(config, { ...message, waitForClose: true });
    await withinWatchdog(quitReceived);
    const result = await Promise.race([accepted, new Promise((resolve) => setImmediate(resolve))]);
    assert.equal(result, undefined);
    acknowledgeQuit();
    const closed = await withinWatchdog(accepted);
    assert.deepEqual(closed.accepted, message.to);
    assert.ok(closed.acceptedAt instanceof Date);
  });
});

test('ön denetim uzun SMTP süresiyle de QUIT yanıtına takılmaz', async () => {
  await withSmtpServer('stallQuit', async ({ config, commands, quitReceived }) => {
    const probe = verifySmtpConnection(config);
    await withinWatchdog(quitReceived);
    assert.equal((await withinWatchdog(probe)).greetingCode, 220);
    assert.equal(commands.some((command) => command.startsWith('MAIL FROM')), false);
  });
});

for (const [mode, expectedCode, statusCode] of [['rejectSender', 'SMTP_SENDER_REJECTED', 550], ['closeService', 'SMTP_CONNECTION_FAILED', 421]]) {
  test(`SMTP ${mode} alıcı denemesi başlatmaz ve turu durduran hata döndürür`, async (t) => {
    const { sendMail } = await import('../src/server/mail/mailService.js');
    const { retryableSmtpReason } = await import('../src/domain/reminders/reminderRunOutcome.js');
    await withSmtpServer(mode, async ({ config, commands }) => {
      for (const [name, value] of Object.entries({
        SMTP_HOST: config.host, SMTP_PORT: String(config.port), SMTP_FROM: config.from,
        SMTP_USERNAME: '', SMTP_PASSWORD: '', SMTP_USE_STARTTLS: 'false'
      })) {
        const previous = process.env[name];
        t.after(() => { if (previous === undefined) delete process.env[name]; else process.env[name] = previous; });
        process.env[name] = value;
      }
      const result = await sendMail(message);
      assert.equal(result.code, expectedCode);
      assert.equal(result.temporaryRejection, statusCode === 421);
      assert.equal(result.deliveryMayHaveEscaped, false);
      assert.equal(retryableSmtpReason(result, result.code, new AbortController().signal, 'SCHEDULER'), expectedCode);
      assert.equal(commands.some((command) => command.startsWith('RCPT TO')), false);
    });
  });
}

test('tüm alıcılar reddedilince geçici ret alıcı sırasından bağımsız kalır', async () => {
  await withSmtpServer('mixedRejections', async ({ config }) => {
    const to = ['permanent@example.internal', 'temporary@example.internal'];
    for (const recipients of [to, [...to].reverse()]) {
      await assert.rejects(sendSmtpMail(config, { ...message, to: recipients }), {
        code: 'SMTP_NO_RECIPIENTS', statusCode: 450, deliveryMayHaveEscaped: false
      });
    }
  });
});

test('alıcı komutundaki bağlantı kesintisi diğer alıcıları durdurmayan ertelenebilir hatadır', async () => {
  await withSmtpServer('resetRecipient', async ({ config }) => {
    await assert.rejects(sendSmtpMail(config, message), {
      code: 'SMTP_CONNECTION_FAILED', recipientInterrupted: true, deliveryMayHaveEscaped: false
    });
  });
});

test('kesin posta kutusu reddi diğer alıcıya DATA gönderimini engellemez', async () => {
  await withSmtpServer('partialRejection', async ({ config, commands }) => {
    const result = await sendSmtpMail(config, { ...message, to: ['permanent@example.internal', ...message.to] });
    assert.deepEqual(result.accepted, message.to);
    assert.deepEqual(result.rejected, [{ address: 'permanent@example.internal', statusCode: 550 }]);
    assert.ok(commands.includes('DATA'));
  });
});
