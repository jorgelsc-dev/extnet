const statusText = document.getElementById("statusText");
const latencyText = document.getElementById("latencyText");
const checkedAt = document.getElementById("checkedAt");
const dataSaverToggle = document.getElementById("dataSaverToggle");
const recheckBtn = document.getElementById("recheckBtn");

function formatStatus(status) {
  if (status === "good") return "Conexión estable";
  if (status === "poor") return "Conexión lenta";
  if (status === "offline") return "Sin conexión";
  return "Sin datos";
}

function formatLatency(latencyMs) {
  if (latencyMs === null || latencyMs === undefined) return "--";
  return `${latencyMs} ms`;
}

function formatCheckedAt(value) {
  if (!value) return "Última revisión: --";
  const date = new Date(value);
  return `Última revisión: ${date.toLocaleString("es-ES")}`;
}

function render(state) {
  statusText.textContent = formatStatus(state.connectivity.status);
  latencyText.textContent = formatLatency(state.connectivity.latencyMs);
  checkedAt.textContent = formatCheckedAt(state.connectivity.checkedAt);
  dataSaverToggle.checked = state.dataSaverEnabled;
}

async function refresh() {
  const state = await chrome.runtime.sendMessage({ type: "get_status" });
  render(state);
}

recheckBtn.addEventListener("click", async () => {
  recheckBtn.disabled = true;
  recheckBtn.textContent = "Revisando...";

  try {
    const response = await chrome.runtime.sendMessage({ type: "recheck" });
    if (response?.connectivity) {
      const state = await chrome.runtime.sendMessage({ type: "get_status" });
      render(state);
    }
  } finally {
    recheckBtn.disabled = false;
    recheckBtn.textContent = "Revisar ahora";
  }
});

dataSaverToggle.addEventListener("change", async (event) => {
  await chrome.runtime.sendMessage({
    type: "toggle_data_saver",
    enabled: event.target.checked
  });
});

refresh();
