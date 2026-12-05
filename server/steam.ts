import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

const provider = 'https://steamcommunity.com/openid/login';
const namespace = 'http://specs.openid.net/auth/2.0';
const selector = namespace + '/identifier_select';
const requiredFields = ['op_endpoint', 'claimed_id', 'identity', 'return_to', 'response_nonce'];

export async function verifySteam(
  query: URLSearchParams, expected: string, transport = fetch, now = Date.now()
) {
  for (const key of new Set(query.keys())) if (query.getAll(key).length !== 1) throw new Error('STEAM_INVALID_RESPONSE');
  const get = (name: string) => query.get('openid.' + name);
  if (get('ns') !== namespace || get('mode') !== 'id_res' || get('op_endpoint') !== provider ||
      get('return_to') !== expected || get('identity') !== get('claimed_id') || !get('sig')) {
    throw new Error('STEAM_INVALID_RESPONSE');
  }
  const id = get('claimed_id')?.match(/^https:\/\/steamcommunity\.com\/openid\/id\/(\d{17})$/)?.[1];
  const nonce = get('response_nonce');
  const issued = Date.parse(nonce?.slice(0, 20) ?? '');
  const signed = get('signed')?.split(',') ?? [];
  if (!id || !nonce || !Number.isFinite(issued) || Math.abs(now - issued) > 300000 ||
      !requiredFields.every(field => signed.includes(field))) throw new Error('STEAM_INVALID_RESPONSE');

  const body = new URLSearchParams();
  for (const [key, value] of query) if (key.startsWith('openid.')) body.set(key, value);
  body.set('openid.mode', 'check_authentication');
  const response = await transport(provider, { method: 'POST', body, signal: AbortSignal.timeout(8000), redirect: 'error' });
  const verified = (await response.text()).split(/\r?\n/).includes('is_valid:true');
  if (!response.ok || !verified) throw new Error('STEAM_SIGNATURE_REJECTED');
  return id;
}

export async function beginSteam(openBrowser: (url: string) => Promise<void>, signal = new AbortController().signal) {
  const state = randomBytes(24).toString('hex');
  let finish: (id: string | Error) => void;
  let port = 0;
  let expected = '';
  let inflight = false;
  const listener = createServer(async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Content-Type', 'text/plain; charset=utf-8');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Content-Security-Policy', "default-src 'none'");
    if (request.method !== 'GET' || request.headers.host !== `127.0.0.1:${port}` ||
        !request.url || request.url.length > 8192 || !request.url.startsWith('/steam/callback?')) {
      response.writeHead(404).end('Not found');
      return;
    }
    const query = new URL(request.url, 'http://127.0.0.1').searchParams;
    if (query.get('state') !== state || inflight || signal.aborted) {
      response.writeHead(400).end('Invalid callback');
      return;
    }
    inflight = true;
    try {
      if (query.get('openid.mode') === 'cancel') {
        response.writeHead(200).end('Вход отменён. Можно закрыть вкладку.');
        finish(new Error('STEAM_CANCELLED'));
        return;
      }
      const id = await verifySteam(query, expected);
      if (signal.aborted) return;
      response.writeHead(200).end('SteamID подтверждён. Можно закрыть вкладку и вернуться в Trip Rust Copilot.');
      finish(id);
    } catch {
      response.writeHead(400).end('Steam не подтвердил вход. Попробуйте ещё раз из приложения.');
      finish(new Error('STEAM_INVALID_RESPONSE'));
    }
  });
  await new Promise<void>((resolve, reject) => {
    listener.once('error', reject);
    listener.listen(0, '127.0.0.1', resolve);
  });
  port = (listener.address() as AddressInfo).port;
  const origin = `http://127.0.0.1:${port}`;
  expected = origin + '/steam/callback?state=' + state;
  const steam = new URL(provider);
  steam.search = new URLSearchParams({
    'openid.ns': namespace,
    'openid.identity': selector, 'openid.claimed_id': selector, 'openid.mode': 'checkid_setup',
    'openid.realm': origin + '/', 'openid.return_to': expected
  }).toString();
  try {
    return await new Promise<string>((resolve, reject) => {
      const terminate = () => finish(new Error('STEAM_CANCELLED'));
      const timeout = setTimeout(() => finish(new Error('STEAM_TIMED_OUT')), 5 * 60 * 1000);
      finish = result => {
        clearTimeout(timeout);
        signal.removeEventListener('abort', terminate);
        if (result instanceof Error) reject(result);
        else resolve(result);
      };
      if (signal.aborted) return terminate();
      signal.addEventListener('abort', terminate, { once: true });
      void openBrowser(steam.href).catch(() => finish(new Error('STEAM_BROWSER_UNAVAILABLE')));
    });
  } finally {
    listener.close();
    listener.closeAllConnections();
  }
}
