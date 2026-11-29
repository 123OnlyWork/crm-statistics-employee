const profileLink = '#legacy-auth-form .legacy__auth-form__user-name a[href="/app/users/me/profile"]';
let employeeName = '';
let route = null;
let activeSince = null;
let suspended = false;
let loadPath = null;

let rules = [];
let pending = null;

function record(path, counter, end, start) {
  if (!employeeName) return;
  chrome.runtime.sendMessage({path, counter, end, start, employeeName}).then(result => {
    if (!result?.ok) console.warn('Статистика ЦРМ: событие не сохранено');
  }).catch(() => {});
}

function update(now = Date.now()) {
  const name = currentProfileName();
  if (name !== employeeName) {
    activeSince = null;
    route = null;
    loadPath = null;
    pending = null;
    initialized = false;
    employeeName = name;
  }
  if (!employeeName) return;
  const next = crmRoute(location.href);
  if (activeSince !== null && route) record(route, 'milliseconds', now, activeSince);
  if (next !== route) {
    if (next) {
      const first = !initialized;
      if (first) loadPath = next;
      record(next, first ? 'loads' : 'visits', now);
    }
    route = next;
    pending = null;
  }
  initialized = true;
  activeSince = route && !suspended && !document.hidden && document.hasFocus() ? now : null;
}

let initialized = false;
update();
document.addEventListener('DOMContentLoaded', () => update(), {once:true});
setInterval(update, 5000);
addEventListener('load', () => setTimeout(() => {
  const navigationEntry = performance.getEntriesByType('navigation')[0];
  if (loadPath && navigationEntry?.loadEventEnd > 0) {
    record(loadPath, 'loadTime', Date.now(), Math.round(navigationEntry.loadEventEnd));
  }
}, 0), {once:true});
addEventListener('focus', () => update());
addEventListener('blur', () => update());
addEventListener('popstate', () => update());
addEventListener('hashchange', () => update());
window.navigation?.addEventListener('currententrychange', () => update());
document.addEventListener('visibilitychange', () => update());
addEventListener('pagehide', () => { suspended = true; update(); });
addEventListener('pageshow', event => {
  suspended = false;
  if (event.persisted && route && route === crmRoute(location.href)) {
    record(route, 'visits', Date.now());
  }
  update();
});

chrome.storage.local.get('rules').then(saved => { rules = saved.rules || []; });
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.rules) {
    rules = changes.rules.newValue || [];
    pending = null;
  }
});

function confirmations(rule) {
  return Array.from(document.querySelectorAll(rule.success))
    .filter(node => node.getClientRects().length && getComputedStyle(node).visibility === 'visible')
    .map(node => [node, node.textContent.trim()])
    .filter(([, text]) => !rule.text || text.includes(rule.text));
}

function arm(event, selectorKey) {
  if (!event.isTrusted || !(event.target instanceof Element)) return;
  const path = crmRoute(location.href);
  if (!path || commentRoutes.has(path)) return;
  const matching = rules.filter(rule => path.startsWith(rule.path) &&
    rule[selectorKey] && event.target.closest(rule[selectorKey]));
  if (matching.length) {
    pending = {
      path, expires: Date.now() + 20000,
      checks: matching.map(rule => ({rule, before: new Map(confirmations(rule))}))
    };
  }
}

document.addEventListener('click', event => arm(event, 'button'), true);
document.addEventListener('submit', event => arm(event, 'form'), true);

new MutationObserver(() => {
  if (!pending) return;
  if (Date.now() > pending.expires || crmRoute(location.href) !== pending.path) {
    pending = null;
    return;
  }
  const confirmed = pending.checks.some(({rule, before}) => {
    const visible = confirmations(rule);
    if (visible.some(([node, text]) => !before.has(node) || before.get(node) !== text)) return true;
    for (const node of before.keys()) {
      if (!visible.some(([current]) => current === node)) before.delete(node);
    }
    return false;
  });
  if (confirmed) {
    record(pending.path, 'comments', Date.now());
    pending = null;
  }
}).observe(document, {subtree:true, childList:true, characterData:true, attributes:true});


function currentProfileName() {
  return document.querySelector(profileLink)?.textContent.normalize('NFC').trim().replace(/\s+/gu, ' ') || '';
}

chrome.runtime.onMessage.addListener((request, sender, respond) => {
  if (request?.type !== 'personal-profile' || sender.url !== chrome.runtime.getURL('personal.html')) return;
  respond({name:currentProfileName()});
});
