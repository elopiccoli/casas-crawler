const database = "https://casas-crawler-default-rtdb.firebaseio.com";
const storageKey = "casas-crawler:last-request";
const dialog = document.querySelector("#requestDialog");
const form = document.querySelector("#urlRequestForm");
const input = document.querySelector("#requestUrl");
const type = document.querySelector("#requestType");
const send = document.querySelector("#submitRequest");
const status = document.querySelector("#requestStatus");
const states = {
  pendiente: "Enlace recibido. Se va a revisar en el próximo ciclo automático.",
  incorporado: "Se incorporaron los avisos que cumplen tus filtros. Podés recargar el listado.",
  revision: "Enlace recibido. Esta inmobiliaria o tipo de ficha necesita revisión.",
  sin_coincidencias: "El enlace no devolvió avisos con los filtros actuales.",
  error: "No se pudo leer el sitio de la inmobiliaria. Podés volver a enviar el enlace."
};

let lastId;
try { lastId = localStorage.getItem(storageKey); } catch {}
let timer;

document.querySelector("#openRequest").addEventListener("click", () => {
  dialog.showModal();
  void refreshStatus();
  timer = setInterval(refreshStatus, 20000);
});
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
    lastId = id;
    try { localStorage.setItem(storageKey, id); } catch {}
    input.value = "";
    status.textContent = states.pendiente;
  } catch {
    status.textContent = "No se pudo enviar el enlace. Volvé a intentar.";
  } finally {
    send.disabled = false;
  }
});

function requestUrl(id) {
  return `${database}/solicitudes/${id}.json`;
}

async function refreshStatus() {
  if (!/^[a-f0-9]{32}$/.test(lastId || "") || send.disabled) return;
  const id = lastId;
  try {
    const response = await fetch(requestUrl(id), { cache: "no-store", signal: AbortSignal.timeout(10000) });
    if (!response.ok) return;
    const request = await response.json();
    if (id === lastId && !send.disabled && states[request?.estado]) status.textContent = states[request.estado];
  } catch {}
}
