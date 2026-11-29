const el = id => document.getElementById(id);
const days = new Intl.DateTimeFormat('sv-SE', {dateStyle:'short', timeZone:'Asia/Tomsk'});
const metrics = ['milliseconds', 'visits', 'loads', 'loadTime', 'measured', 'comments'];
const empty = () => Object.fromEntries(metrics.map(key => [key, 0]));
let name;
let generation = 0;

function renderRow(target, label, row) {
  const seconds = Math.floor(row.milliseconds / 1000);
  const duration = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(value => String(value).padStart(2, '0')).join(':');
  const loadTime = row.measured ? Math.round(row.loadTime / row.measured) + ' мс' : '—';
  const line = target.insertRow();
  for (const value of [label, duration, row.visits, row.loads, loadTime, row.comments]) {
    const cell = line.insertCell();
    cell.textContent = value;
    if (cell.cellIndex === 0) cell.title = label;
  }
}

async function render() {
  const request = ++generation;
  const keys = Array.from({length:Number(el('period').value)}, (_, index) =>
    'personal:' + JSON.stringify([name, days.format(Date.now() - index * 86400000)]));
  const saved = await chrome.storage.local.get(keys);
  if (request !== generation) return;
  const routes = new Map();
  const total = empty();
  for (const records of Object.values(saved)) {
    for (const [route, row] of Object.entries(records)) {
      if (!routes.has(route)) routes.set(route, empty());
      for (const metric of metrics) {
        routes.get(route)[metric] += row[metric];
        total[metric] += row[metric];
      }
    }
  }
  el('totals').replaceChildren();
  el('rows').replaceChildren();
  if (routes.size) renderRow(el('totals'), 'Всего', total);
  for (const [route, row] of [...routes].sort((a,b) => b[1].milliseconds - a[1].milliseconds)) {
    renderRow(el('rows'), route, row);
  }
  el('report').hidden = !routes.size;
  el('status').textContent = routes.size ? 'Часовой пояс: Томск' : 'За этот период пока нет событий.';
}

function showError() {
  el('status').textContent = 'Не удалось загрузить личную статистику.';
}

async function init() {
  el('period').disabled = true;
  const [tab] = await chrome.tabs.query({active:true, currentWindow:true});
  const profile = tab?.id != null && await chrome.tabs.sendMessage(tab.id, {type:'personal-profile'}).catch(() => null);
  if (!profile?.name) {
    el('status').textContent = 'Открой ЦРМ под своей учётной записью и нажми на значок расширения.';
    return;
  }
  name = profile.name;
  el('profile').textContent = name;
  const ready = await chrome.runtime.sendMessage({type:'personal-ready'});
  if (!ready?.ok) throw Error('Personal statistics unavailable');
  el('period').disabled = false;
  el('period').addEventListener('change', () => void render().catch(showError));
  chrome.storage.onChanged.addListener((changes, area) => {
    const prefix = 'personal:' + JSON.stringify([name]).slice(0, -1) + ',';
    if (area === 'local' && Object.keys(changes).some(key => key.startsWith(prefix))) void render().catch(showError);
  });
  await render();
}
void init().catch(showError);
