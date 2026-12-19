let switchState = false;

let switchOverlay = document.createElement('div');
switchOverlay.style.position = 'fixed';
switchOverlay.style.right = '10px';
switchOverlay.style.top = '10px';
switchOverlay.style.width = '50px';
switchOverlay.style.height = '50px';
switchOverlay.style.backgroundColor = 'rgba(0, 0, 0, 0.8)';
switchOverlay.style.color = 'white';
switchOverlay.style.fontSize = '14px';
switchOverlay.style.padding = '5px';
switchOverlay.style.zIndex = '2147483647';
switchOverlay.style.borderRadius = '10px';
switchOverlay.style.textAlign = 'center';
switchOverlay.style.cursor = 'pointer';
switchOverlay.style.display = 'flex';
switchOverlay.style.justifyContent = 'center';
switchOverlay.style.alignItems = 'center';
switchOverlay.title = 'onvista Stock URL Finder · Direktansicht';
switchOverlay.innerText = 'OFF';
document.body.appendChild(switchOverlay);

switchOverlay.addEventListener('click', function () {
  switchState = !switchState;
  switchOverlay.innerText = switchState ? 'ON' : 'OFF';
  if (!switchState) return closeResult();
  const chart = pageChart();
  if (lastChart?.page === window.location.href && (!chart ||
      (new URL(lastChart.result).pathname === new URL(historyUrl(chart.href)).pathname &&
       new URL(lastChart.result).searchParams.get('idNotation') === chart.searchParams.get('idNotation')))) {
    showResult(lastChart.result);
  } else if (chart) {
    showResult(historyUrl(chart.href), chart);
  } else {
    showWaitingStatus();
  }
});

// Use Berlin calendar dates like the chart, with UTC arithmetic to avoid DST shifts.
function chartToday() {
  const date = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(new Date());
  return new Date(date);
}

function subtractMonths(today, months) {
  const date = new Date(today);
  date.setUTCMonth(date.getUTCMonth() - months, 1);
  const last = new Date(date);
  last.setUTCMonth(last.getUTCMonth() + 1, 0);
  date.setUTCDate(Math.min(today.getUTCDate(), last.getUTCDate()));
  return date;
}

function historyRange(start, today) {
  const days = (today - start) / 86400000;
  if (days < 7) return 'D' + Math.max(1, days);
  let months = (today.getUTCFullYear() - start.getUTCFullYear()) * 12
    + today.getUTCMonth() - start.getUTCMonth();
  if (subtractMonths(today, months) > start) months++;
  return months < 12 ? 'M' + months : 'Y' + Math.ceil(months / 12);
}

function historyUrl(input) {
  if (typeof input !== 'string' || !URL.canParse(input)) return;
  const chart = new URL(input);
  const path = chart.pathname.match(/^\/api\/v1\/instruments\/(STOCK|FUND)\/\d+\/(simple_)?chart_history$/);
  const params = chart.searchParams;
  const idNotation = params.get('idNotation');
  if (chart.origin !== 'https://api.onvista.de' || !path || !/^\d+$/.test(idNotation)) return;

  const result = new URL(chart.pathname.replace(/(simple_)?chart_history$/, 'eod_history'), chart.origin);
  result.searchParams.set('idNotation', idNotation);
  const today = chartToday();
  let range = params.get('range');
  let start;
  if (params.has('startDate')) {
    const date = params.get('startDate').split('T')[0];
    start = new Date(date);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(start.getTime()) ||
        start > today || start.toISOString().slice(0, 10) !== date) return;
    range = historyRange(start, today);
  } else if (range === 'YTD') {
    start = new Date(Date.UTC(today.getUTCFullYear(), 0, 1));
    range = historyRange(start, today);
  } else if (range !== 'MAX') {
    if (!/^[DWMY][1-9]\d{0,2}$/.test(range)) return;
    const count = Number(range.slice(1));
    const unit = range[0];
    if (unit === 'M' || unit === 'Y') {
      start = subtractMonths(today, unit === 'Y' ? count * 12 : count);
    } else {
      start = new Date(today);
      start.setUTCDate(start.getUTCDate() - count * (unit === 'W' ? 7 : 1));
      // Portfolio Performance needs a month range instead of W1. Keep the exact start.
      if (unit === 'W') range = historyRange(start, today);
    }
  }
  result.searchParams.set('range', range);
  if (start) result.searchParams.set('startDate', start.toISOString().slice(0, 10));
  return result.href;
}

let overlay;
let lastChart;

function pageChart() {
  const data = document.getElementById('__NEXT_DATA__');
  if (!data) return;
  let page;
  try {
    page = JSON.parse(data.textContent)?.props?.pageProps;
  } catch {
    return;
  }
  const snapshot = page?.data?.snapshot;
  const instrument = snapshot?.instrument;
  const quote = snapshot?.quote;
  const current = new URL(window.location.href);
  if (!instrument?.isin || !current.pathname.endsWith('-' + instrument.isin) ||
      !['STOCK', 'FUND'].includes(instrument.entityType) ||
      !/^\d+$/.test(instrument.entityValue)) return;
  const notation = current.searchParams.get('notation') ?? page.idNotation ?? quote?.market?.idNotation;
  if (!/^\d+$/.test(notation)) return;
  const base = 'https://api.onvista.de/api/v1/instruments/';
  const chart = new URL(base + instrument.entityType + '/' + instrument.entityValue + '/simple_chart_history');
  chart.searchParams.set('idNotation', notation);
  chart.searchParams.set('range', 'Y1');
  return chart;
}

function showWaitingStatus() {
  const page = new URL(window.location.href);
  const isin = page.pathname.match(/-([A-Z]{2}[A-Z0-9]{9}\d)\/?$/)?.[1];
  const notation = page.searchParams.get('notation');
  const snapshot = isin && window.performance?.getEntriesByType('resource').findLast(entry => {
    if (!entry.name.startsWith('https://api.onvista.de/')) return false;
    const url = new URL(entry.name);
    return url.pathname === '/api/v1/stocks/ISIN:' + isin + '/snapshot' &&
      (!notation || url.searchParams.get('idNotation') === notation);
  });
  // Cross-origin resource timing can hide the HTTP status. Never infer a 429.
  closeResult();
  overlay = document.createElement('div');
  overlay.id = 'onvista-stock-url-status';
  overlay.style.cssText = 'position:fixed;top:80px;right:10px;max-width:320px;padding:14px;' +
    'background:#202124;color:white;z-index:2147483647;border-radius:10px;font:14px/1.5 Arial';
  overlay.textContent = snapshot?.responseStatus === 429
    ? 'Onvista meldet zu viele Anfragen (HTTP 429). Bitte später erneut versuchen.'
    : 'Noch keine passenden Kursdaten. Warte auf eine Chartanfrage.';
  document.body.appendChild(overlay);
}

function closeResult() {
  overlay?.remove();
  overlay = undefined;
}

window.addEventListener('keydown', event => {
  if (event.key === 'Escape') closeResult();
});

window.addEventListener('message', event => {
  if (event.source !== window || event.data?.type !== 'ONVISTA_API_REQUEST') return;
  const result = historyUrl(event.data.url);
  if (!result) return;
  lastChart = {page: window.location.href, result};
  if (switchState) showResult(result);
});

function showResult(ppUrl, fallbackChart) {
    closeResult();

    const template = `
      <div id="onvista-stock-url-result" style="position: fixed; left: 25%; top: 25%; width: 50%; height: 50%; background-color: rgba(0, 0, 0, 0.8); color: white; font-size: 20px; padding: 20px; z-index: 2147483647; border-radius: 10px;">
      <h2 style="margin: 0; color: white; text-shadow: 2px 2px 4px rgba(0, 0, 0, 0.5); font-family: Arial, sans-serif; font-size: 24px;">onvista Json Stock Url Finder</h2>
      ${fallbackChart ? `<label>Zeitraum für Kurs-URL <select style="color:black;background:white"><option value="Y1">1 Jahr</option><option value="M1">1 Monat</option><option value="W1">1 Woche</option><option value="D1">1 Tag</option><option value="YTD">Seit Jahresbeginn</option><option value="MAX">Max</option></select></label>` : ""}
      <button style="position: absolute; right: 10px; top: 10px; font-size: 20px; color: white; background-color: black; border: none; border-radius: 50%; width: 30px; height: 30px; text-align: center;" onclick="document.body.removeChild(this.parentNode);">X</button>
        
        <div style="height: 70%; overflow: auto; padding-right: 20px;margin-top: 20px;">

        
        <div>
          <div style="display: grid; grid-template-columns: 20% 70% 10%; padding-top: 10px;">
            <span style="color: white; text-shadow: 2px 2px 4px rgba(0, 0, 0, 0.5); font-family: Arial, sans-serif; font-size: 18px;">Kurs URL: </span>
            <span data-course-url style="color: white; text-shadow: 2px 2px 4px rgba(0, 0, 0, 0.5); font-family: Arial, sans-serif; font-size: 18px; text-align: center;">${ppUrl}</span>
            <button style="font-size: 20px; color: white; background-color: black; border: none; border-radius: 10px; text-align: center;" onclick="navigator.clipboard.writeText(this.previousElementSibling.innerText); this.style.color = 'black'; this.style.backgroundColor = 'white'; setTimeout(() => {this.style.color = 'white'; this.style.backgroundColor = 'black';}, 1000);">Copy</button>
          </div> 
          <div style="display: grid; grid-template-columns: 20% 70% 10%; padding-top: 10px;">
            <span style="color: white; text-shadow: 2px 2px 4px rgba(0, 0, 0, 0.5); font-family: Arial, sans-serif; font-size: 18px;">Pfad zum Datum: </span>
            <span style="color: white; text-shadow: 2px 2px 4px rgba(0, 0, 0, 0.5); font-family: Arial, sans-serif; font-size: 18px; text-align: center;">$.datetimeLast[*]</span>
            <button style="font-size: 20px; color: white; background-color: black; border: none; border-radius: 10px; text-align: center;" onclick="navigator.clipboard.writeText(this.previousElementSibling.innerText); this.style.color = 'black'; this.style.backgroundColor = 'white'; setTimeout(() => {this.style.color = 'white'; this.style.backgroundColor = 'black';}, 1000);">Copy</button>
          </div> 
          <div style="display: grid; grid-template-columns: 20% 70% 10%; padding-top: 10px;">
            <span style="color: white; text-shadow: 2px 2px 4px rgba(0, 0, 0, 0.5); font-family: Arial, sans-serif; font-size: 18px;">Pfad zum Kurs: </span>
            <span style="color: white; text-shadow: 2px 2px 4px rgba(0, 0, 0, 0.5); font-family: Arial, sans-serif; font-size: 18px; text-align: center;">$.last[*]</span>
            <button style="font-size: 20px; color: white; background-color: black; border: none; border-radius: 10px; text-align: center;" onclick="navigator.clipboard.writeText(this.previousElementSibling.innerText); this.style.color = 'black'; this.style.backgroundColor = 'white'; setTimeout(() => {this.style.color = 'white'; this.style.backgroundColor = 'black';}, 1000);">Copy</button>
          </div>
          <div style="display: grid; grid-template-columns: 20% 70% 10%; padding-top: 10px;">
            <span style="color: white; text-shadow: 2px 2px 4px rgba(0, 0, 0, 0.5); font-family: Arial, sans-serif; font-size: 18px;">Pfad zum Tagestief: </span>
            <span style="color: white; text-shadow: 2px 2px 4px rgba(0, 0, 0, 0.5); font-family: Arial, sans-serif; font-size: 18px; text-align: center;">$.low[*]</span>
            <button style="font-size: 20px; color: white; background-color: black; border: none; border-radius: 10px; text-align: center;" onclick="navigator.clipboard.writeText(this.previousElementSibling.innerText); this.style.color = 'black'; this.style.backgroundColor = 'white'; setTimeout(() => {this.style.color = 'white'; this.style.backgroundColor = 'black';}, 1000);">Copy</button>
          </div>
          <div style="display: grid; grid-template-columns: 20% 70% 10%; padding-top: 10px;">
            <span style="color: white; text-shadow: 2px 2px 4px rgba(0, 0, 0, 0.5); font-family: Arial, sans-serif; font-size: 18px;">Pfad zum Tageshoch: </span>
            <span style="color: white; text-shadow: 2px 2px 4px rgba(0, 0, 0, 0.5); font-family: Arial, sans-serif; font-size: 18px; text-align: center;">$.high[*]</span>
            <button style="font-size: 20px; color: white; background-color: black; border: none; border-radius: 10px; text-align: center;" onclick="navigator.clipboard.writeText(this.previousElementSibling.innerText); this.style.color = 'black'; this.style.backgroundColor = 'white'; setTimeout(() => {this.style.color = 'white'; this.style.backgroundColor = 'black';}, 1000);">Copy</button>
          </div>
          <div style="display: grid; grid-template-columns: 20% 70% 10%; padding-top: 10px;">
            <span style="color: white; text-shadow: 2px 2px 4px rgba(0, 0, 0, 0.5); font-family: Arial, sans-serif; font-size: 18px;">Pfad zum Volumen: </span>
            <span style="color: white; text-shadow: 2px 2px 4px rgba(0, 0, 0, 0.5); font-family: Arial, sans-serif; font-size: 18px; text-align: center;">$.volume[*]</span>
            <button style="font-size: 20px; color: white; background-color: black; border: none; border-radius: 10px; text-align: center;" onclick="navigator.clipboard.writeText(this.previousElementSibling.innerText); this.style.color = 'black'; this.style.backgroundColor = 'white'; setTimeout(() => {this.style.color = 'white'; this.style.backgroundColor = 'black';}, 1000);">Copy</button>
          </div>
      </div>
      
        <div>
          <div id="sponsorLinksContainer" style="position: absolute; bottom: 10px; left: 50%; transform: translateX(-50%);">
            <div style="margin-left: -24px";>
              <h2 style="color: white; text-shadow: 2px 2px 4px rgba(0, 0, 0, 0.5); font-family: Arial, sans-serif; font-size: 18px;">Sponsor Me</h2>
            </div>
            <a href="https://www.buymeacoffee.com/svenknoerzer" target="_blank" style="margin-right: 10px;"><img src="https://www.buymeacoffee.com/assets/img/guidelines/download-assets-sm-1.svg" style="width: 150px; height: auto;"></a>
            <a href="https://www.paypal.com/paypalme/svenknoerzer" target="_blank"><img src="https://www.paypalobjects.com/digitalassets/c/website/marketing/apac/C2/logos-buttons/optimize/44_Grey_PayPal_Pill_Button.png" style="width: 134px; height: auto;"></a>
          </div>
        </div>
      </div>
    `;

    const templateElement = document.createElement('template');
    templateElement.innerHTML = template.trim();
    overlay = templateElement.content.firstChild;
    document.body.appendChild(overlay);
    if (fallbackChart) {
      const select = overlay.querySelector('select');
      select.addEventListener('change', () => {
        fallbackChart.searchParams.set('range', select.value);
        overlay.querySelector('[data-course-url]').textContent = historyUrl(fallbackChart.href);
      });
    }
}
