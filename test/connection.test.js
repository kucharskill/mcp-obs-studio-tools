import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { WebSocketServer } from 'ws';
import { withObs } from '../src/obs.js';
import { closeObsConnection } from '../src/connection.js';

test('one persistent connection serves agents, cancellation, config changes and reconnect without replay', async () => {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await once(server, 'listening');
  let connections = 0, closed = 0, requests = 0, drop = false, responseDelay = 50;
  server.on('connection', socket => {
    connections++;
    socket.on('close', () => closed++);
    socket.send(JSON.stringify({ op: 0, d: { obsWebSocketVersion: '5.7.2', rpcVersion: 1 } }));
    socket.on('message', async bytes => {
      const { op, d } = JSON.parse(bytes.toString());
      if (op === 1) socket.send(JSON.stringify({ op: 2, d: { negotiatedRpcVersion: 1 } }));
      if (op !== 6) return;
      requests++;
      if (drop) { socket.terminate(); return; }
      await delay(responseDelay);
      if (socket.readyState === 1) socket.send(JSON.stringify({ op: 7, d: { requestId: d.requestId, requestType: d.requestType, requestStatus: { result: true, code: 100 }, responseData: { obsVersion: 'fixture' } } }));
    });
  });
  const settings = { url: `ws://127.0.0.1:${server.address().port}/`, password: undefined, executable: undefined, stateDir: undefined, timeout: 2000 };
  const read = signal => withObs(obs => obs.call('GetVersion'), signal, settings);
  try {
    await Promise.all([read(), read(), read()]);
    await delay(150); await read();
    assert.equal(connections, 1); assert.equal(closed, 0);
    const active = new AbortController(), queued = new AbortController();
    const before = requests;
    const cancelled = read(active.signal);
    const rejected = assert.rejects(cancelled, /cancelled/);
    const deadline = Date.now() + 2000;
    while (requests === before && Date.now() < deadline) await delay(5);
    const skipped = read(queued.signal), skipRejected = assert.rejects(skipped);
    queued.abort(); await skipRejected;
    const healthy = read();
    active.abort(); await rejected;
    assert.equal((await healthy).obsVersion, 'fixture');
    assert.equal(requests, before + 2); assert.equal(connections, 1); assert.equal(closed, 0);
    responseDelay = 200;
    await assert.rejects(withObs(obs => obs.call('GetVersion'), undefined, { ...settings, timeout: 100 }), /timed out/);
    responseDelay = 50; await read();
    assert.equal(connections, 1); assert.equal(closed, 0);
    drop = true;
    const beforeDrop = requests;
    await assert.rejects(read(), /disconnected/);
    assert.equal(requests, beforeDrop + 1);
    drop = false; await read();
    assert.equal(connections, 2);
    await withObs(obs => obs.call('GetVersion'), undefined, { ...settings, url: settings.url + 'changed' });
    await delay(20);
    assert.equal(connections, 3); assert.equal(closed, 2);
  } finally {
    await closeObsConnection();
    for (const socket of server.clients) socket.terminate();
    await new Promise(resolve => server.close(resolve));
  }
});
