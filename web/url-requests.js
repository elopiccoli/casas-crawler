const database = "https://casas-crawler-default-rtdb.firebaseio.com";
const storageKey = "casas-crawler:requests";
const legacyKey = "casas-crawler:last-request";
const dialog = document.querySelector("#requestDialog");
const form = document.querySelector("#urlRequestForm");
const input = document.querySelector("#requestUrl");
const type = document.querySelector("#requestType");
const send = document.querySelector("#submitRequest");
const status = document.querySelector("#requestStatus");
const title = document.querySelector("#requestTitle");
const historyTitle = document.querySelector("#requestHistoryTitle");
const historyList = document.querySelector("#requestHistory");
const emptyHistory = document.querySelector("#requestHistoryEmpty");
const states = {
  pendiente: "Pendiente de procesamiento",
  incorporado: "Incorporado al listado",
  revision: "Necesita revisión",
  sin_coincidencias: "Sin avisos que cumplan los filtros",
  error: "No se pudo leer el sitio"
};

const validId = value => /^[a-f0-9]{32}$/.test(value || "");
const requests = readHistory();
let timer;
let refreshing = false;

function openDialog(showForm) {
  title.textContent = showForm ? "Agregar una inmobiliaria o un aviso" : "Mis enlaces";
  form.hidden = !showForm;
  historyTitle.hidden = !showForm;
  renderHistory();
  dialog.showModal();
  if (showForm) input.focus();
  void refreshHistory();
  timer = setInterval(refreshHistory, 20000);
}

document.querySelector("#openRequest").addEventListener("click", () => openDialog(true));
document.querySelector("#openHistory").addEventListener("click", () => openDialog(false));
document.querySelector("#closeRequest").addEventListener("click", () => dialog.close());
dialog.addEventListener("close", () => clearInterval(timer));
document.querySelector("#reloadCatalog").addEventListener("click", () => location.reload());

form.addEventListener("submit", async event => {
  event.preventDefault();
  let url;
  try {
    const value = input.value.trim();
    url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
    url.hash = "";
    url.search = "";
    if (url.protocol !== "https:" || url.port || url.username || url.password
      || !url.hostname.includes(".") || url.href.length > 1024) throw Error();
  } catch {
    status.textContent = "Ingresá un enlace HTTPS de la inmobiliaria o del aviso.";
    input.focus();
    return;
  }

  send.disabled = true;
  status.textContent = "Enviando el enlace…";
  try {
    const id = crypto.randomUUID().replaceAll("-", "");
    const response = await fetch(requestUrl(id), {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: url.href, tipo: type.value, estado: "pendiente", creado: { ".sv": "timestamp" } }),
      signal: AbortSignal.timeout(15000)
    });
    if (!response.ok) throw Error();
    requests.unshift({ id, url: url.href, estado: "pendiente" });
    requests.splice(20);
    storeHistory();
    renderHistory();
    input.value = "";
    status.textContent = "Enlace recibido. Podés seguir su estado en Mis enlaces.";
  } catch {
    status.textContent = "No se pudo enviar el enlace. Volvé a intentar.";
  } finally {
    send.disabled = false;
  }
});

function requestUrl(id) {
  return `${database}/solicitudes/${id}.json`;
}

function readHistory() {
  let stored = [];
  let legacy;
  try {
    legacy = localStorage.getItem(legacyKey);
    const parsed = JSON.parse(localStorage.getItem(storageKey));
    if (Array.isArray(parsed)) stored = parsed.filter(entry => validId(entry?.id)).slice(0, 20);
  } catch {}
  if (validId(legacy) && !stored.some(entry => entry.id === legacy)) stored.push({ id: legacy });
  return stored.slice(0, 20);
}

function storeHistory() {
  try { localStorage.setItem(storageKey, JSON.stringify(requests)); } catch {}
}

function renderHistory() {
  emptyHistory.hidden = requests.length > 0;
  historyList.replaceChildren(...requests.map(request => {
    const row = document.createElement("li");
    const label = document.createElement("strong");
    label.textContent = Object.hasOwn(states, request.estado) ? states[request.estado]
      : request.noDisponible ? "Estado no disponible. Volvé a abrir Mis enlaces para reintentar."
        : "Consultando estado…";
    const url = document.createElement("span");
    url.textContent = request.url || "Enlace enviado anteriormente";
    row.append(label, url);
    return row;
  }));
}

async function refreshHistory() {
  if (refreshing || !requests.length) return;
  refreshing = true;
  try {
    await Promise.all(requests.map(async request => {
      try {
        const response = await fetch(requestUrl(request.id), { cache: "no-store", signal: AbortSignal.timeout(10000) });
        const data = response.ok ? await response.json() : null;
        if (data && Object.hasOwn(states, data.estado)) {
          request.estado = data.estado;
          request.url = data.url || request.url;
          request.noDisponible = false;
        } else request.noDisponible = true;
      } catch {
        request.noDisponible = true;
      }
    }));
    storeHistory();
    renderHistory();
  } finally {
    refreshing = false;
  }
}
