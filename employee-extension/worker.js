importScripts('routes.js', 'deployment.js');

const counters = new Set(['loads', 'visits', 'milliseconds', 'comments', 'loadTime']);
const dayFormat = new Intl.DateTimeFormat('sv-SE', {dateStyle:'short', timeZone:'Asia/Tomsk'});
let sending = false;
let pendingWrite = Promise.resolve();
let migration;

function serialize(task) {
  const result = pendingWrite.then(task);
  pendingWrite = result.catch(() => {});
  return result;
}

async function mergePersonal(entries, updates) {
  const days = new Map();
  for (const {name, data} of Object.values(entries)) {
    const key = 'personal:' + JSON.stringify([name, data.day]);
    if (!days.has(key)) days.set(key, []);
    days.get(key).push(data);
  }
  if (!days.size) return;
  const existing = await chrome.storage.local.get([...days.keys()]);
  for (const [key, records] of days) {
    const routes = existing[key] || {};
    for (const {path, kind, amount} of records) {
      const row = routes[path] ||= {loads:0, visits:0, milliseconds:0, comments:0, loadTime:0, measured:0};
      row[kind] += amount;
      if (kind === 'loads') row.visits++;
      if (kind === 'loadTime') row.measured++;
    }
    updates[key] = routes;
  }
}

function migratePersonal() {
  migration ||= serialize(async () => {
    if ((await chrome.storage.local.get('personalReady')).personalReady) return;
    const keys = (await chrome.storage.local.getKeys()).filter(key => key.startsWith('cloud:'));
    const updates = {personalReady:true};
    if (keys.length) await mergePersonal(await chrome.storage.local.get(keys), updates);
    await chrome.storage.local.set(updates);
  }).catch(error => {
    migration = undefined;
    throw error;
  });
  return migration;
}

chrome.runtime.onMessage.addListener((request, sender, respond) => {
  if (request?.type !== 'personal-ready' || sender.url?.split('#')[0] !== chrome.runtime.getURL('personal.html')) return;
  migratePersonal().then(() => respond({ok:true}), () => respond({ok:false}));
  return true;
});

async function save(event) {
  if (!counters.has(event.counter)) return;
  const end = Math.min(Math.trunc(event.end), Date.now());
  const values = [];
  if (event.counter === 'milliseconds') {
    let start = Math.max(Math.trunc(event.start), end - 6000);
    while (start < end) {
      const shift = 7 * 3600000;
      const midnight = (Math.floor((start + shift) / 86400000) + 1) * 86400000 - shift;
      const stop = Math.min(end, midnight);
      values.push([dayFormat.format(start), stop - start, stop]);
      start = stop;
    }
  } else {
    const amount = event.counter === 'loadTime' ? Math.trunc(event.start) : 1;
    values.push([dayFormat.format(end), amount, end]);
  }
  const entries = {};
  for (const [day, amount, at] of values) {
    const id = crypto.randomUUID();
    entries['cloud:' + id] = {name:event.employeeName, data:{
      id, path:event.path, kind:event.counter, at, day, amount
    }};
  }
  if (!Object.keys(entries).length) return;
  await migratePersonal();
  await serialize(async () => {
    const updates = {...entries};
    await mergePersonal(entries, updates);
    await chrome.storage.local.set(updates);
  });
}

chrome.runtime.onMessage.addListener((event, sender, respond) => {
  if (sender.frameId !== 0 || sender.origin !== 'https://rus-erp.ru' ||
      !sender.tab || !event || typeof event.employeeName !== 'string' ||
      event.employeeName.length > 120 || !event.employeeName.includes(' ') ||
      typeof event.path !== 'string' || !/^\/app(?:[/#]|$)/.test(event.path) ||
      event.path.length > 512 || !Number.isFinite(event.end)) return;
  if (['milliseconds', 'loadTime'].includes(event.counter) &&
      (!Number.isFinite(event.start) || event.start < 0)) return;
  if (event.counter === 'loadTime' && event.start > 3600000) return;
  const tabKey = 'profile:' + sender.tab.id;
  chrome.storage.session.set({[tabKey]:event.employeeName})
    .then(() => save(event)).then(() => respond({ok:true}), () => respond({ok:false}));
  return true;
});

chrome.tabs.onRemoved.addListener(tabId => {
  void chrome.storage.session.remove('profile:' + tabId);
});

async function call(path, payload) {
  const response = await fetch(CRM_DEPLOYMENT.origin + path, {
    method: payload ? 'POST' : 'GET',
    headers:{Authorization:'Bearer ' + CRM_DEPLOYMENT.key, 'Content-Type':'application/json'},
    body:payload ? JSON.stringify(payload) : undefined,
    redirect:'error', signal:AbortSignal.timeout(15000)
  });
  if (!response.ok) throw Error('HTTP ' + response.status);
  return response.json();
}

async function sync() {
  if (sending) return;
  sending = true;
  try {
    const keys = (await chrome.storage.local.getKeys()).filter(key => key.startsWith('cloud:'));
    if (!keys.length) return;
    await migratePersonal();
    const {cutoff} = await call('/api/sync-state');
    if (!Number.isSafeInteger(cutoff)) throw Error('Invalid cutoff');
    for (let offset = 0; offset < keys.length; offset += 200) {
      const saved = await chrome.storage.local.get(keys.slice(offset, offset + 200));
      const groups = new Map();
      for (const [key, row] of Object.entries(saved)) {
        if (row.data.at > cutoff) continue;
        if (!groups.has(row.name)) groups.set(row.name, []);
        groups.get(row.name).push([key, row.data]);
      }
      for (const [name, rows] of groups) {
        const result = await call('/api/events', {name, events:rows.map(([, event]) => event)});
        if (result.ok !== true || result.accepted !== rows.length) throw Error('Upload not confirmed');
        const archive = Object.fromEntries(rows.map(([, event]) => [
          'history:' + event.id, {name, data:event}
        ]));
        await chrome.storage.local.set(archive);
        await chrome.storage.local.remove(rows.map(([key]) => key));
      }
    }
  } catch (error) {
    console.warn('CRM statistics sync:', error.message);
  } finally {
    sending = false;
  }
}

async function schedule() {
  await chrome.alarms.create('cloud-poll', {periodInMinutes:5});
  const now = Date.now();
  const shift = 7 * 3600000;
  const offset = (11 * 60 + 55) * 60000;
  let next = Math.floor((now + shift) / 86400000) * 86400000 + offset - shift;
  if (next <= now) next += 86400000;
  await chrome.alarms.create('cloud-daily', {when:next, periodInMinutes:1440});
  void sync();
}
chrome.runtime.onInstalled.addListener(schedule);
chrome.runtime.onStartup.addListener(schedule);
chrome.alarms.onAlarm.addListener(({name}) => {
  if (name === 'cloud-poll' || name === 'cloud-daily') void sync();
});
const commentFilter = {
  urls:[
    'https://rus-erp.ru/app/ozon/overload-stats/comments/*',
    'https://rus-erp.ru/app/ozon/purchased-competitor/update-comment-our-product*'
  ],
  types:['xmlhttprequest']
};
const inFlight = new Map();

chrome.webRequest.onBeforeRequest.addListener(details => {
  if (details.tabId < 0 || details.frameId !== 0 || details.initiator !== 'https://rus-erp.ru') return;
  if (details.method !== 'POST' && details.method !== 'PUT') return;
  const key = 'comment:' + details.requestId;
  const remember = chrome.tabs.get(details.tabId).then(async tab => {
    const path = tab.url && commentRoute(details.method, details.url, crmRoute(tab.url));
    const tabKey = 'profile:' + details.tabId;
    const employeeName = (await chrome.storage.session.get(tabKey))[tabKey];
    if (path && employeeName) await chrome.storage.session.set({[key]:{path, employeeName}});
  }).catch(() => {});
  inFlight.set(key, remember);
  void remember.finally(() => { if (inFlight.get(key) === remember) inFlight.delete(key); });
}, commentFilter);

async function finishComment(details, succeeded) {
  const key = 'comment:' + details.requestId;
  await inFlight.get(key);
  const record = (await chrome.storage.session.get(key))[key];
  if (!record) return;
  await chrome.storage.session.remove(key);
  if (succeeded && details.statusCode >= 200 && details.statusCode < 300 &&
      commentRoute(details.method, details.url, record.path)) {
    await save({path:record.path, counter:'comments', end:Date.now(), employeeName:record.employeeName});
  }
}
chrome.webRequest.onCompleted.addListener(d => { void finishComment(d, true); }, commentFilter);
chrome.webRequest.onErrorOccurred.addListener(d => { void finishComment(d, false); }, commentFilter);
