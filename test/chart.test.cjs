const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const base = 'https://api.onvista.de/api/v1/instruments/';
const uber = base + 'STOCK/155412997/';
const notation = 'idNotation=254604298';

function load(today = '2026-03-31', page, href = 'https://www.onvista.de/aktien/Uber-Aktie-US90353T1007?notation=254604298', resources = []) {
  let request, toggle, message, overlay;
  class Clock extends Date {
    constructor(...args) {
      super(...(args.length ? args : [today + 'T12:00:00Z']));
    }
    static now() { return new Clock().getTime(); }
  }
  let change;
  const select = {addEventListener(type, fn) { change = fn; }};
  const window = {
    location: {href},
    performance: {getEntriesByType: () => resources},
    addEventListener(type, fn) { if (type === 'message') message = fn; },
    postMessage(data) { message({data, source: window}); }
  };
  const document = {
    createElement(tag) {
      if (tag === 'template') return {
        get content() { return {firstChild: {
          html: this.innerHTML,
          remove() { overlay = undefined; },
          querySelector(selector) {
            assert.ok(this.html.includes(selector === 'select' ? '<select' : 'data-course-url'));
            return selector === 'select' ? select : this;
          }
        }}; }
      };
      return {style: {}, remove() { overlay = undefined; }, addEventListener(type, fn) { toggle = fn; }};
    },
    body: {
      appendChild(node) { if (node.html || node.id) overlay = node; },
      removeChild() { overlay = undefined; }
    },
    getElementById(id) {
      if (id === '__NEXT_DATA__' && page) return {textContent: JSON.stringify({props: {pageProps: page}})};
    }
  };
  const chrome = {
    webRequest: {onBeforeRequest: {addListener(fn) { request = fn; }}},
    scripting: {executeScript(options) {
      assert.equal(options.target.tabId, 17);
      options.func(...options.args);
    }}
  };
  for (const file of ['background.js', 'content.js']) {
    const source = fs.readFileSync(path.join(__dirname, '../extension', file), 'utf8');
    vm.runInNewContext(source, {URL, URLSearchParams, Date: Clock, chrome, document, window});
  }
  return {
    toggle,
    select(value) { select.value = value; change(); },
    status() { return overlay?.id && overlay.textContent; },
    result() { if (overlay?.id) return; return overlay?.textContent ?? overlay?.html.match(/https:\/\/api\.onvista\.de[^<]+/)?.[0]; },
    send(url) {
      overlay = undefined;
      request({url, tabId: 17});
      return this.result();
    }
  };
}

for (const endpoint of ['chart_history', 'simple_chart_history']) {
  test(endpoint + ' forwards selected periods only when ON', () => {
    const extension = load();
    const prefix = uber + endpoint + '?' + notation + '&';
    const result = uber + 'eod_history?' + notation + '&';
    assert.equal(extension.send(prefix + 'range=M1'), undefined);
    extension.toggle();
    for (const [query, expected] of [
      ['range=D1', 'range=D1&startDate=2026-03-30'],
      ['range=W1', 'range=M1&startDate=2026-03-24'],
      ['range=M1', 'range=M1&startDate=2026-02-28'],
      ['range=Y1', 'range=Y1&startDate=2025-03-31'],
      ['range=MAX', 'range=MAX'],
      ['startDate=2026-01-01', 'range=M3&startDate=2026-01-01'],
      ['startDate=2026-02-28&resolution=1D', 'range=M1&startDate=2026-02-28'],
      ['resolution=1D&startDate=2026-02-28T12%3A00%3A00Z', 'range=M1&startDate=2026-02-28']
    ]) assert.equal(extension.send(prefix + query), result + expected, query);
    extension.toggle();
    assert.equal(extension.send(prefix + 'range=Y1'), undefined);
  });

  test(endpoint + ' handles funds, leap days and reordered parameters', () => {
    const extension = load('2024-02-29');
    extension.toggle();
    const fund = base + 'FUND/123/';
    assert.equal(extension.send(fund + endpoint + '?range=Y1&idNotation=456'),
      fund + 'eod_history?idNotation=456&range=Y1&startDate=2023-02-28');
  });
}

test('invalid inputs never show a result', () => {
  const extension = load();
  extension.toggle();
  for (const suffix of ['simple_chart_history_extra?idNotation=1&range=D1',
    'simple_chart_history?range=M1', 'simple_chart_history?idNotation=abc&range=M1',
    'simple_chart_history?idNotation=1&range=bad', 'simple_chart_history?idNotation=1',
    'simple_chart_history?idNotation=1&startDate=2026-02-30&resolution=1D',
    'eod_history?idNotation=1&range=D1']) {
    assert.equal(extension.send(uber + suffix), undefined, suffix);
  }
});

const page = {
  idNotation: 254604298,
  data: {snapshot: {
    instrument: {entityType: 'STOCK', entityValue: '155412997', isin: 'US90353T1007'},
    quote: {market: {idNotation: 252350657}}
  }}
};

test('Uber opens on ON without any network event and supports manual range changes', () => {
  const extension = load(undefined, page);
  extension.toggle();
  assert.equal(extension.result(), uber + 'eod_history?' + notation + '&range=Y1&startDate=2025-03-31');
  extension.select('M1');
  assert.equal(extension.result(), uber + 'eod_history?' + notation + '&range=M1&startDate=2026-02-28');
  extension.toggle();
  assert.equal(extension.result(), undefined);
});

test('ON uses the matching preloaded period and rejects stale page snapshots', () => {
  const extension = load(undefined, page);
  extension.send(uber + 'simple_chart_history?' + notation + '&range=M1');
  extension.toggle();
  assert.equal(extension.result(), uber + 'eod_history?' + notation + '&range=M1&startDate=2026-02-28');
  const stale = load(undefined, page, 'https://www.onvista.de/aktien/Apple-Aktie-US0378331005');
  stale.toggle();
  assert.equal(stale.result(), undefined);
});

test('only an observed 429 for this snapshot reports throttling and a later chart takes over', () => {
  const name = 'https://api.onvista.de/api/v1/stocks/ISIN:US90353T1007/snapshot?' + notation;
  for (const [url, status, expected] of [
    [name, 429, /HTTP 429/],
    [name, 0, /Warte/],
    [name.replace('254604298', '1'), 429, /Warte/]
  ]) {
    const extension = load(undefined, undefined, undefined, [{name: url, responseStatus: status}]);
    extension.toggle();
    assert.match(extension.status(), expected);
    assert.match(extension.send(uber + 'simple_chart_history?' + notation + '&range=M1'), /eod_history/);
  }
  const extension = load(undefined, page, undefined, [{name, responseStatus: 429}]);
  extension.toggle();
  assert.match(extension.result(), /eod_history/);
});
