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
    error: 'Ошибка сохранения. Проверь, открыт ли Eagle, и попробуй снова.'
  }[state] || 'Отправить в Eagle';
  button.setAttribute('aria-label', button.title);
}
function position() {
  const rect = active?.getBoundingClientRect();
  const visible = active?.isConnected && rect.width >= 42 && rect.height >= 42 &&
    rect.right >= 36 && rect.bottom >= 36 && rect.left < innerWidth - 36 && rect.top < innerHeight - 36;
  host.style.setProperty('display', visible ? 'block' : 'none', 'important');
  if (!visible) return;
  host.style.setProperty('left', `${Math.min(rect.right, innerWidth) - 38}px`, 'important');
  host.style.setProperty('top', `${Math.max(0, rect.top) + 4}px`, 'important');
}
document.addEventListener('pointerover', async event => {
  if (event.composedPath().includes(host)) return;
  const media = event.target.closest?.('img, video');
  const url = media ? mediaSource(media) : '';
  if (media === active && url === source) return;
  const request = ++generation;
  active = /^(https?:|data:|blob:)/i.test(url) ? media : undefined;
  source = active ? url : undefined;
  position();
  if (!active) return;
  render(states.get(url));
  try {
    
    const result = await chrome.runtime.sendMessage({ type: 'status', source: url });
    if (request === generation && result?.saved) render('saved');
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
  try {
    let payload = url;
    if (url.startsWith('blob:')) {
      const file = await (await fetch(url)).blob();
      payload = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
      });
    }
    
    const urlName = url.startsWith('http') ? new URL(url).pathname.split('/').pop() : '';
    const name = (media.alt || urlName?.replace(/\.[^.]+$/, '') || document.title || 'Eagle').slice(0, 180);
    const result = await chrome.runtime.sendMessage({ type: 'save', source: url, url: payload, name, website: location.href });
    if (result?.ok) {
      state = 'saved';
      if (!result.duplicate) bubble().catch(() => {});
    }
  } catch { /* The red button offers a retry. */ }
  states.set(url, state);
  if (active === media && mediaSource(media) === url) render(state);
});
