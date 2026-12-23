const host = document.createElement('div');
host.style.cssText = 'all:initial!important;position:fixed!important;z-index:2147483647!important;display:none!important';
const shadow = host.attachShadow({ mode: 'closed' });
const style = document.createElement('style');
style.textContent = `
button { display:grid;place-items:center;width:34px;height:34px;border:0;border-radius:9px;
background:#458cfb;color:white;cursor:pointer;font:bold 20px system-ui;box-shadow:0 2px 6px #0004 }
button[data-state=saved] { background:#246653 }
button[data-state=error] { background:#b42332 }
button:disabled { cursor:default;opacity:1 }
img { width:26px;height:26px;clip-path:polygon(15% 35%,21% 26%,28% 20%,37% 15%,46% 13%,57% 13%,66% 16%,73% 21%,68% 26%,64% 33%,61% 40%,60% 48%,61% 56%,65% 64%,71% 71%,78% 75%,72% 80%,64% 84%,55% 87%,47% 87%,38% 85%,30% 81%,24% 75%,19% 67%,16% 58%,16% 48%,19% 39%,23% 32%,15% 35%,23% 32%,73% 21%,76% 24%,81% 30%,85% 38%,87% 45%,87% 50%,82% 46%,77% 43%,72% 43%,65% 45%,67% 38%,70% 31%,76% 24%,73% 21%,23% 32%) }
`;
const button = document.createElement('button');
button.type = 'button';
const icon = document.createElement('img');
icon.src = chrome.runtime.getURL('eagle-icon.png');
icon.alt = '';
shadow.append(style, button);
document.documentElement.append(host);

let active;
let source;
let audio;
let generation = 0;
const states = new Map();
const errors = new Map();

function mediaSource(media) {
  return media.currentSrc || media.src || media.querySelector('source[src]')?.src || '';
}
function render(state = '') {
  button.dataset.state = state;
  button.disabled = state === 'saved' || state === 'pending';
  if (state === 'saved' || state === 'pending') button.textContent = state === 'saved' ? '✓' : '…';
  else button.replaceChildren(icon);
  button.title = {
    saved: 'Уже сохранено в Eagle', pending: 'Отправляю в Eagle…',
    error: errors.get(source) || 'Ошибка сохранения. Проверь, открыт ли Eagle, и попробуй снова.'
  }[state] || 'Отправить в Eagle';
  button.setAttribute('aria-label', button.title);
}
const badges = new Map();

function place(overlay, media) {
  const rect = media?.getBoundingClientRect();
  const leftInset = Math.min(24, Math.max(4, (rect?.width ?? 0) * 0.05));
  const bottomInset = Math.min(72, Math.max(6, (rect?.height ?? 0) * 0.14));
  const left = Math.max(0, rect?.left ?? 0) + leftInset;
  const top = Math.min(innerHeight, rect?.bottom ?? 0) - 34 - bottomInset;
  const visible = media?.isConnected && rect.width >= 42 && rect.height >= 42 &&
    left + 34 <= Math.min(innerWidth, rect.right) && top >= Math.max(0, rect.top);
  overlay.style.setProperty('display', visible ? 'block' : 'none', 'important');
  if (!visible) return;
  overlay.style.setProperty('left', `${left}px`, 'important');
  overlay.style.setProperty('top', `${top}px`, 'important');
}

function markSaved(media, url) {
  if (!media.isConnected || mediaSource(media) !== url) return;
  const existing = badges.get(media);
  if (existing?.url === url) return;
  existing?.overlay.remove();
  const overlay = document.createElement('div');
  overlay.style.cssText = 'all:initial!important;position:fixed!important;z-index:2147483647!important;pointer-events:none!important';
  const root = overlay.attachShadow({ mode: 'closed' });
  const check = document.createElement('span');
  check.textContent = '✓';
  check.setAttribute('role', 'img');
  check.setAttribute('aria-label', 'Сохранено в Eagle');
  check.style.cssText = 'display:grid;place-items:center;width:34px;height:34px;border-radius:9px;background:#246653;color:white;font:bold 20px system-ui;box-shadow:0 2px 6px #0004';
  root.append(check);
  document.documentElement.append(overlay);
  badges.set(media, { url, overlay });
  place(overlay, media);
}

function position() {
  place(host, active && button.dataset.state !== 'saved' ? active : undefined);
  for (const [media, badge] of badges) {
    if (!media.isConnected || mediaSource(media) !== badge.url) {
      badge.overlay.remove();
      badges.delete(media);
    } else {
      place(badge.overlay, media);
    }
  }
}

async function restoreBadge(media) {
  const url = mediaSource(media);
  if (!/^(https?:|data:|blob:)/i.test(url)) return;
  try {
    const directVideo = await pinterestMp4(media, url).catch(() => '');
    const result = await chrome.runtime.sendMessage({ type: 'status', source: directVideo || url });
    if (result?.saved) {
      states.set(url, 'saved');
      markSaved(media, url);
      if (active === media && mediaSource(media) === url) render('saved');
      position();
    }
  } catch { /* The extension may have been reloaded. */ }
}

const mediaObserver = new IntersectionObserver(entries => {
  for (const entry of entries) if (entry.isIntersecting) restoreBadge(entry.target);
});
function observeMedia(root) {
  if (root.matches?.('img, video')) mediaObserver.observe(root);
  for (const media of root.querySelectorAll?.('img, video') ?? []) mediaObserver.observe(media);
}
observeMedia(document);
new MutationObserver(records => {
  for (const record of records) {
    for (const element of record.addedNodes) observeMedia(element);
    for (const element of record.removedNodes) {
      if (element.matches?.('img, video') && !element.isConnected) mediaObserver.unobserve(element);
      for (const media of element.querySelectorAll?.('img, video') ?? []) {
        if (!media.isConnected) mediaObserver.unobserve(media);
      }
    }
  }
}).observe(document.documentElement, { childList: true, subtree: true });
function mediaLoaded(event) {
  if (!event.target.matches?.('img, video')) return;
  position();
  restoreBadge(event.target);
}
document.addEventListener('load', mediaLoaded, true);
document.addEventListener('loadedmetadata', mediaLoaded, true);
document.addEventListener('pointerover', async event => {
  if (event.composedPath().includes(host)) return;
  const media = event.target.closest?.('img, video');
  const url = media ? mediaSource(media) : '';
  if (media === active && url === source) return;
  const request = ++generation;
  active = /^(https?:|data:|blob:)/i.test(url) ? media : undefined;
  source = active ? url : undefined;
  if (active) render(states.get(url));
  position();
  if (!active) return;
  try {
    
    const directVideo = await pinterestMp4(media, url).catch(() => '');
    const result = await chrome.runtime.sendMessage({ type: 'status', source: directVideo || url });
    if (request === generation && result?.saved) {
      states.set(url, 'saved');
      markSaved(media, url);
      render('saved');
      position();
    }
  } catch { /* The click reports any persistent storage error. */ }
}, true);
addEventListener('scroll', position, true);
addEventListener('resize', position);

async function bubble() {
  if (!audio) return;
  await audio.resume();
  const now = audio.currentTime;
  const tone = audio.createOscillator();
  const gain = audio.createGain();
  tone.frequency.setValueAtTime(640, now);
  tone.frequency.exponentialRampToValueAtTime(180, now + 0.11);
  gain.gain.setValueAtTime(0.13, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
  tone.connect(gain).connect(audio.destination);
  tone.start(now);
  tone.stop(now + 0.13);
}
async function pinterestMp4(media, sourceUrl) {
  const pin = location.pathname.match(/^\/pin\/(\d+)\/?$/);
  if (!pin || !/(^|\.)pinterest\.com$/i.test(location.hostname) || media.tagName !== 'VIDEO') return '';
  const asset = [media.poster, sourceUrl, ...Array.from(media.querySelectorAll('source[src]'), item => item.src)]
    .filter(value => /^https?:\/\/[^/]*\.pinimg\.com\//i.test(value))
    .map(value => value.match(/[a-f0-9]{32}/i)?.[0]).find(Boolean);
  const area = video => {
    const rect = video.getBoundingClientRect();
    return Math.max(0, Math.min(rect.right, innerWidth) - Math.max(0, rect.left)) *
      Math.max(0, Math.min(rect.bottom, innerHeight) - Math.max(0, rect.top));
  };
  const currentArea = area(media);
  const isPrimary = currentArea > 0 && [...document.querySelectorAll('video')].every(video =>
    video === media || area(video) < currentArea);
  const result = await chrome.runtime.sendMessage({
    type: 'pinterest-mp4', pin: pin[1], asset, allowUnique: isPrimary,
    pageUrls: asset ? [...new Set([...document.scripts].flatMap(script =>
      (script.textContent.match(/https:\/\/v\d*\.pinimg\.com\/videos\/[a-z\d_./%-]+\.mp4\b/gi) ?? [])
        .filter(url => url.includes(asset))))].slice(0, 30) : []
  });
  return result?.url || '';
}

button.addEventListener('click', async event => {
  if (!event.isTrusted || !active || button.disabled) return;
  const media = active;
  const url = mediaSource(media);
  if (!url || states.get(url) === 'pending') return;
  states.set(url, 'pending');
  render('pending');
  try {
    audio ??= new AudioContext();
    audio.resume().catch(() => {});
  } catch { /* Audio availability does not affect the import. */ }
  let state = 'error';
  let errorMessage = 'Не удалось прочитать видео или связаться с расширением.';
  try {
    const directVideo = await pinterestMp4(media, url).catch(() => '');
    let payload = directVideo || url;
    if (media.tagName === 'VIDEO' && /\.m3u8(?:[?#]|$)/i.test(payload)) {
      errorMessage = 'Плеер отдаёт поток (HLS). Прямой MP4 не найден.';
      throw new Error('No direct video file');
    }
    if (payload.startsWith('blob:')) {
      errorMessage = 'Плеер не отдаёт отдельный видеофайл. Прямой MP4 не найден.';
      const file = await (await fetch(url)).blob();
      payload = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
      });
    }
    
    const urlName = payload.startsWith('http') ? new URL(payload).pathname.split('/').pop() : '';
    const name = (media.alt || urlName?.replace(/\.[^.]+$/, '') || document.title || 'Eagle').slice(0, 180);
    errorMessage = 'Eagle не подтвердил импорт. Проверь, что Eagle открыт.';
    const result = await chrome.runtime.sendMessage({ type: 'save', source: directVideo || url, url: payload, name, website: location.href });
    if (result?.ok) {
      state = 'saved';
      if (!result.duplicate) bubble().catch(() => {});
    }
  } catch { /* The red button offers a retry. */ }
  if (state === 'error') errors.set(url, errorMessage);
  else errors.delete(url);
  states.set(url, state);
  if (state === 'saved') markSaved(media, url);
  if (active === media && mediaSource(media) === url) render(state);
  position();
});
