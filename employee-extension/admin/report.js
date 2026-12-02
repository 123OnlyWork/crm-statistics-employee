const el = id => document.getElementById(id);
const localDate = new Intl.DateTimeFormat('sv-SE', {dateStyle:'short', timeZone:'Asia/Tomsk'});
const localTime = new Intl.DateTimeFormat('ru-RU', {dateStyle:'short', timeStyle:'medium', timeZone:'Asia/Tomsk'});
const dayMs = 86400000;
el('to').value = localDate.format(new Date());
el('from').value = localDate.format(Date.now()-6*dayMs);
let records = [];
let period;

let session;

function logout(message = '') {
  session?.controller.abort();
  session = undefined;
  records = [];
  period = undefined;
  el('rows').replaceChildren();
  el('section').replaceChildren(new Option('Все разделы', ''));
  el('collection').textContent = '';
  el('result').hidden = true;
  el('admin').hidden = true;
  el('login').hidden = false;
  el('key').value = '';
  el('status').textContent = message;
  el('key').focus();
}

async function call(path, method, current) {
  const response = await fetch(CRM_DEPLOYMENT.origin + path, {
    method, headers:{Authorization:'Bearer ' + current.key},
    cache:'no-store', redirect:'error',
    signal:AbortSignal.any([current.controller.signal, AbortSignal.timeout(25000)])
  });
  if (response.status === 401 && session === current) {
    logout('Ключ не принят. Введите ключ администратора.');
    return;
  }
  if (!response.ok) throw Error('Яндекс Cloud ответил HTTP ' + response.status);
  return response.json();
}

function duration(ms) {
  if (ms == null) return '—';
  const seconds = Math.floor(ms / 1000);
  const remainder = (ms % 60000) / 1000;
  const format = value => value.toLocaleString('ru-RU', {maximumFractionDigits:3});
  if (seconds >= 3600) {
    return Math.floor(seconds / 3600) + ' ч ' + Math.floor(seconds / 60) % 60 + ' мин ' + format(remainder) + ' с';
  }
  if (seconds >= 60) return Math.floor(seconds / 60) + ' мин ' + format(remainder) + ' с';
  return format(remainder) + ' с';
}

function summarize(rows) {
  const groups = new Map();
  for (const item of rows) {
    if (!groups.has(item.event_path)) {
      groups.set(item.event_path, {path:item.event_path, staff:new Set(), visits:0,
        loads:0, milliseconds:0, comments:0, load_time_ms:0, load_samples:0,
        hasLoadMetrics:true});
    }
    const group = groups.get(item.event_path);
    group.staff.add(item.employee_id);
    for (const key of ['visits','loads','milliseconds','comments']) group[key] += item[key];
    if (item.load_samples == null || item.load_time_ms == null) {
      group.hasLoadMetrics = false;
    } else {
      group.load_samples += item.load_samples;
      group.load_time_ms += item.load_time_ms;
    }
  }
  return [...groups.values()].sort((a,b) => b.visits-a.visits || a.path.localeCompare(b.path));
}

function visibleRecords() {
  const section = el('section').value;
  return section ? records.filter(item => item.event_path === section) : records;
}

function updateSectionOptions() {
  const select = el('section');
  const selected = select.value;
  const paths = [...new Set(records.map(item => item.event_path))].sort((a,b) => a.localeCompare(b, 'ru'));
  select.replaceChildren(new Option('Все разделы', ''),
    ...paths.map(path => new Option(path, path)));
  if (paths.includes(selected)) select.value = selected;
}

function render() {
  const body = el('rows');
  body.replaceChildren();
  for (const item of visibleRecords()) {
    const row = body.insertRow();
    for (const value of [item.event_path, item.employee_name || item.employee_id,
      item.visits, item.loads, duration(item.milliseconds), duration(item.load_time_ms),
      duration(item.average_load), item.comments]) {
      row.insertCell().textContent = value;
    }
  }
}

el('section').addEventListener('change', render);
el('export').addEventListener('click', async () => {
  const current = session;
  if (!current || !period) return;
  el('export').disabled = true;
  try {
    const metrics = ['Визиты','Загрузки','В фокусе','Комментарии',
      'Ожидание всего','Замеры загрузки','Ожидание среднее'];
    const visible = visibleRecords();
    const summary = [['Раздел','Аналитики', ...metrics], ...summarize(visible).map(group => [
      group.path, group.staff.size, group.visits, group.loads, group.milliseconds, group.comments,
      group.hasLoadMetrics ? group.load_time_ms : null, group.hasLoadMetrics ? group.load_samples : null,
      group.hasLoadMetrics && group.load_samples ? group.load_time_ms / group.load_samples : null
    ])];
    const detail = [['Начало периода','Конец периода','ID аналитика','Аналитик','Раздел', ...metrics],
      ...visible.map(item => [period.from, period.to, item.employee_id, item.employee_name || item.employee_id,
        item.event_path, item.visits, item.loads, item.milliseconds, item.comments,
        item.load_time_ms, item.load_samples, item.average_load])];
    await downloadXlsx('crm-' + period.from + '_' + period.to + '.xlsx',
      [['По разделам', summary, [4,6,8]], ['Детализация', detail, [7,9,11]]], current.controller.signal);
  } catch (error) {
    if (session === current) el('status').textContent = 'Ошибка выгрузки Excel: ' + error.message;
  } finally {
    el('export').disabled = false;
  }
});

async function run(target, current, action) {
  const buttons = [...document.querySelectorAll('#login button, #filters button')];
  for (const button of buttons) button.disabled = true;
  try {
    await action();
  } catch (error) {
    if (session === current) {
      if (el('admin').hidden) logout(error.message);
      else target.textContent = error.message;
    }
  } finally {
    for (const button of buttons) button.disabled = false;
  }
}

async function loadReport(current) {
  const from = el('from').value;
  const to = el('to').value;
  const delta = (Date.parse(to)-Date.parse(from))/dayMs;
  if (!(delta >= 0 && delta < 31)) throw Error('Выберите период до 31 календарного дня.');
  el('status').textContent = 'Загрузка…';
  const data = await call('/api/admin/report?' + new URLSearchParams({from,to}), 'GET', current);
  if (session !== current) return;
  if (!Array.isArray(data.rows)) throw Error('Сервер вернул некорректный отчёт.');
  records = data.rows;
  period = {from,to};
  updateSectionOptions();
  render();
  el('login').hidden = true;
  el('admin').hidden = false;
  el('result').hidden = !records.length;
  el('status').textContent = data.truncated ? 'Показаны первые 2000 строк. Сузьте период.' :
    records.length ? 'Отчёт обновлён. Время по Томску.' : 'За этот период в YDB нет событий.';
}

el('login').addEventListener('submit', event => {
  event.preventDefault();
  const key = el('key').value.trim();
  if (session || !key) return;
  const current = {key, controller:new AbortController()};
  session = current;
  el('key').value = '';
  void run(el('status'), current, () => loadReport(current));
});

el('filters').addEventListener('submit', event => {
  event.preventDefault();
  const current = session;
  if (current) void run(el('status'), current, () => loadReport(current));
});

el('logout').addEventListener('click', () => logout());
el('collect').addEventListener('click', () => {
  const current = session;
  if (!current) return;
  void run(el('collection'), current, async () => {
    el('collection').textContent = 'Запрос отправляется…';
    const data = await call('/api/admin/collect', 'POST', current);
    if (session !== current) return;
    el('collection').textContent = 'Сбор запрошен ' + localTime.format(data.requested_at) +
      ' по Томску. Открытые браузеры проверят команду в течение примерно пяти минут. Затем обновите отчёт.';
  });
});
