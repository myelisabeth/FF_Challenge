const pending = new Map();

async function save(message) {
  const { key, url, name, website } = message;
  if ((await chrome.storage.local.get(key))[key]) return { ok: true, duplicate: true };
  const response = await fetch('http://127.0.0.1:41595/api/item/addFromURL', {
    method: 'POST',
    body: JSON.stringify({ url, name, website }),
    signal: AbortSignal.timeout(25000)
  });
  const result = await response.json();
  if (!response.ok || result.status !== 'success') throw new Error('Import failed');
  await chrome.storage.local.set({ [key]: true });
  return { ok: true };
}

async function handle(message) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(message.source));
  const key = 'saved:' + Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  if (message.type === 'status') return { saved: Boolean((await chrome.storage.local.get(key))[key]) };
  let task = pending.get(key);
  if (task) return { ...await task, duplicate: true };
  task = save({ ...message, key }).finally(() => pending.delete(key));
  pending.set(key, task);
  return task;
}

const mp4Pattern = /https:\/\/v\d*\.pinimg\.com\/videos\/[a-z\d_./%-]+\.mp4\b/gi;

function collectMp4(text) {
  return [...new Set(text.match(mp4Pattern) ?? [])];
}

function pinCandidates(html, id) {
  const scoped = [];
  const scripts = html.matchAll(/<script\b[^>]*data-relay-completed-request[^>]*>([\s\S]*?)<\/script>/gi);
  for (const [, script] of scripts) {
    const call = script.match(/__PWS_RELAY_REGISTER_COMPLETED_REQUEST__\(("(?:\\.|[^"\\])*")\s*,([\s\S]*)/);
    if (!call) continue;
    try {
      const request = JSON.parse(decodeURIComponent(JSON.parse(call[1])));
      if (String(request.variables?.pinId) === id) scoped.push(...collectMp4(call[2]));
    } catch { /* Skip malformed metadata blocks. */ }
  }
  return { scoped, all: collectMp4(html) };
}

function selectPinVideo(candidates, asset, allowUnique) {
  const assetId = url => url.match(/[a-f0-9]{32}/i)?.[0]?.toLowerCase() || url;
  const rank = url => {
    const width = Number(url.match(/_(\d+)w\.mp4$/i)?.[1] ?? 0);
    if (/\/expMp4\//i.test(url)) return 20000 + width;
    if (/\/hevc/i.test(url)) return width;
    return 10000 + width;
  };
  const best = urls => [...urls].sort((a, b) => rank(b) - rank(a))[0] || '';
  if (/^[a-f0-9]{32}$/i.test(asset ?? '')) {
    const match = best(candidates.all.filter(url => assetId(url) === asset.toLowerCase()));
    if (match) return match;
  }
  const pool = candidates.scoped.length ? candidates.scoped : candidates.all;
  return allowUnique && new Set(pool.map(assetId)).size === 1 ? best(pool) : '';
}

let pinLookup;
async function lookupPinterestVideo(message) {
  if (pinLookup?.id !== message.pin) {
    const lookup = { id: message.pin };
    lookup.candidates = fetch('https://www.pinterest.com/pin/' + message.pin + '/', {
      credentials: 'omit', signal: AbortSignal.timeout(10000)
    }).then(async response => {
      if (!response.ok) throw new Error('Pin unavailable');
      return pinCandidates(await response.text(), lookup.id);
    }).catch(error => {
      if (pinLookup === lookup) pinLookup = undefined;
      throw error;
    });
    pinLookup = lookup;
  }
  const visible = {
    scoped: [],
    all: /^[a-f0-9]{32}$/i.test(message.asset ?? '') && Array.isArray(message.pageUrls)
      ? message.pageUrls.slice(0, 30).flatMap(url => typeof url === 'string' && collectMp4(url)[0] === url ? [url] : [])
      : []
  };
  const pageMatch = selectPinVideo(visible, message.asset, false);
  if (pageMatch && /\/expMp4\//i.test(pageMatch)) {
    pinLookup.candidates.catch(() => {});
    return { url: pageMatch };
  }
  const candidates = await pinLookup.candidates.catch(() => ({ scoped: [], all: [] }));
  const all = [...candidates.all, ...visible.all];
  return { url: selectPinVideo({ scoped: candidates.scoped, all }, message.asset, message.allowUnique === true) };
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return;
  if (message?.type === 'pinterest-mp4') {
    const pin = typeof message.pin === 'string' && /^\d+$/.test(message.pin) ? message.pin : '';
    if (!pin || !new RegExp('^https://(?:[a-z0-9-]+\\.)?pinterest\\.com/pin/' + pin + '(?:[/?#]|$)', 'i').test(sender.url ?? '')) return;
    lookupPinterestVideo(message).then(reply, () => reply({ url: '' }));
    return true;
  }
  if (typeof message?.source !== 'string') return;
  if (message.type !== 'status' && (message.type !== 'save' ||
      typeof message.url !== 'string' ||
      !/^(https?:\/\/|data:(image\/(jpeg|png|gif|webp|avif)|video\/mp4);base64,)/i.test(message.url))) return;
  handle(message).then(reply, () => reply({ ok: false }));
  return true;
});