import { OBSWebSocket } from 'obs-websocket-js/json';

/** @typedef {ReturnType<typeof import('./config.js').config>} Settings */
/** @type {{obs: OBSWebSocket, url: string, password?: string, ready: Promise<void>, disconnected: Promise<never>}|undefined} */
let session;
let tail = Promise.resolve();
let stopping = false;

/** @param {Settings} settings */
function connect(settings) {
  const obs = new OBSWebSocket();
  /** @type {(error: Error) => void} */
  let rejectDisconnect;
  const disconnected = new Promise((_, reject) => { rejectDisconnect = reject; });
  void disconnected.catch(() => {});
  const current = { obs, url: settings.url, password: settings.password, ready: Promise.resolve(), disconnected: /** @type {Promise<never>} */ (disconnected) };
  session = current;
  obs.once('ConnectionClosed', error => {
    if (session === current) session = undefined;
    rejectDisconnect(error.code === 4009 ? error : new Error('OBS WebSocket disconnected; the request may already have taken effect. Check status before retrying.'));
  });
  current.ready = (async () => {
    const timer = setTimeout(() => { void obs.disconnect().catch(() => {}); rejectDisconnect(new Error('OBS connection timed out')); }, settings.timeout);
    try { await Promise.race([obs.connect(settings.url, settings.password, { rpcVersion: 1, eventSubscriptions: 0 }), disconnected]); }
    catch (error) {
      if (session === current) session = undefined;
      await obs.disconnect().catch(() => {});
      throw error;
    } finally { clearTimeout(timer); }
  })();
  void current.ready.catch(() => {});
  return current;
}

/** Close only the OBS connection owned by this process. */
export async function closeObsConnection() {
  const current = session;
  session = undefined;
  await current?.obs.disconnect().catch(() => {});
}

/** Prevent queued operations from opening connections during MCP shutdown. */
export async function shutdownObs() {
  stopping = true;
  await closeObsConnection();
  await tail;
}

/** Serialize operations against the shared OBS state, with per-operation cancellation.
 * @template T @param {(obs: OBSWebSocket, settings: Settings) => Promise<T>} action
 * @param {Settings} settings @param {AbortSignal} [signal] */
export async function withConnection(action, settings, signal) {
  const combined = signal ? AbortSignal.any([signal, AbortSignal.timeout(settings.timeout)]) : AbortSignal.timeout(settings.timeout);
  const previous = tail;
  /** @type {() => void} */
  let release = () => {};
  const slot = new Promise(resolve => { release = () => resolve(undefined); });
  tail = previous.then(() => slot);
  let removeAbort = () => {};
  const cancellationError = new Error('OBS operation cancelled or timed out; it may already have taken effect. Check obs_status before retrying.');
  const cancelled = new Promise((_, reject) => {
    const abort = () => reject(cancellationError);
    combined.addEventListener('abort', abort, { once: true });
    removeAbort = () => combined.removeEventListener('abort', abort);
  });
  void cancelled.catch(() => {});
  let acquired = false;
  try {
    combined.throwIfAborted();
    await Promise.race([previous, cancelled]);
    acquired = true;
    combined.throwIfAborted();
    if (stopping) throw new Error('OBS MCP is shutting down');
    if (session && (session.url !== settings.url || session.password !== settings.password)) await closeObsConnection();
    const current = session ?? connect(settings);
    await Promise.race([current.ready, cancelled]);
    combined.throwIfAborted();
    const requests = new Proxy(current.obs, { get(target, property) {
      const value = Reflect.get(target, property);
      if (property === 'call' || property === 'callBatch') return (/** @type {unknown[]} */ ...args) => {
        combined.throwIfAborted();
        return Promise.race([Reflect.apply(value, target, args), current.disconnected, cancelled]);
      };
      return typeof value === 'function' ? value.bind(target) : value;
    } });
    // The action settles its local cleanup before releasing the next operation.
    // A cancelled request never closes a healthy connection used by other agents.
    const result = await action(requests, settings);
    if (combined.aborted) throw cancellationError;
    return result;
  } finally {
    removeAbort();
    if (acquired) release(); else void previous.then(() => release());
  }
}
