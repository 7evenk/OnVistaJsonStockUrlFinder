chrome.webRequest.onBeforeRequest.addListener(
  function (details) {
    const url = new URL(details.url);
    const params = url.searchParams;
    if (details.tabId < 0 || url.origin !== 'https://api.onvista.de' ||
        !/^\/api\/v1\/instruments\/(STOCK|FUND)\/\d+\/(simple_)?chart_history$/.test(url.pathname) ||
        !/^\d+$/.test(params.get('idNotation')) ||
        !(params.get('startDate') || /^(MAX|YTD|[DWMY][1-9]\d{0,2})$/.test(params.get('range')))) {
      return;
    }
    chrome.scripting.executeScript({
      target: {tabId: details.tabId},
      func: url => window.postMessage({type: 'ONVISTA_API_REQUEST', url}, '*'),
      args: [details.url]
    });
  },
  {urls: ['https://api.onvista.de/api/v1/instruments/*']}
);
