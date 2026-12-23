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

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id || typeof message?.source !== 'string') return;
  if (message.type !== 'status' && (message.type !== 'save' ||
      typeof message.url !== 'string' ||
      !/^(https?:\/\/|data:(image\/(jpeg|png|gif|webp|avif)|video\/mp4);base64,)/i.test(message.url))) return;
  handle(message).then(reply, () => reply({ ok: false }));
  return true;
});