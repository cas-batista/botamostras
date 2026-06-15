const $ = (selector) => document.querySelector(selector);

const state = {
  defaults: {},
  selectedSheets: new Set(),
  prepared: false,
  botRunning: false,
};

const els = {
  entrada: $("#entrada"),
  servicos: $("#servicos"),
  abas: $("#abas"),
  modo: $("#modo"),
  tipoPadrao: $("#tipo-padrao"),
  servicoPadrao: $("#servico-padrao"),
  convenioPadrao: $("#convenio-padrao"),
  limite: $("#limite"),
  sheetList: $("#sheet-list"),
  previewSummary: $("#preview-summary"),
  previewTable: $("#preview-table"),
  runSummary: $("#run-summary"),
  log: $("#log"),
  botStatus: $("#bot-status"),
  serverStatus: $("#server-status"),
};

function payload() {
  return {
    entrada: els.entrada.value.trim(),
    servicos: els.servicos.value.trim(),
    abas: els.abas.value.trim(),
    modo: els.modo.value,
    tipoPadrao: els.tipoPadrao.value.trim(),
    servicoPadrao: els.servicoPadrao.value.trim(),
    convenioPadrao: els.convenioPadrao.value.trim(),
    limite: Number(els.limite.value || 0),
  };
}

async function api(path, body = null) {
  const response = await fetch(path, {
    method: body ? "POST" : "GET",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json();
  if (!response.ok || data.error) {
    throw new Error(data.error || "Falha na comunicação com o painel.");
  }
  return data;
}

function setBusy(button, busy, text) {
  if (!button) return;
  if (busy) {
    button.dataset.label = button.textContent;
    button.textContent = text || "Aguarde";
    button.disabled = true;
  } else {
    button.textContent = button.dataset.label || button.textContent;
    button.disabled = false;
  }
}

function setStep(stepNumber) {
  document.querySelectorAll(".step").forEach((step) => {
    step.classList.toggle("current", step.dataset.step === String(stepNumber));
  });
}

function appendLog(text) {
  const prefix = els.log.textContent ? "\n" : "";
  els.log.textContent += `${prefix}${text}`;
  els.log.scrollTop = els.log.scrollHeight;
}

function renderPreview(preview) {
  const thead = els.previewTable.querySelector("thead");
  const tbody = els.previewTable.querySelector("tbody");
  thead.innerHTML = "";
  tbody.innerHTML = "";

  if (!preview || !preview.headers || !preview.headers.length) {
    return;
  }

  const visibleHeaders = [
    "aba",
    "tipo",
    "servico",
    "convenio",
    "nome_amostra",
    "numero_inicial",
    "quantidade",
    "talhao",
    "profundidade",
    "profundidade2",
    "cultura",
  ];
  const indexes = visibleHeaders
    .map((header) => preview.headers.indexOf(header))
    .filter((index) => index >= 0);

  const headRow = document.createElement("tr");
  indexes.forEach((index) => {
    const th = document.createElement("th");
    th.textContent = preview.headers[index];
    headRow.appendChild(th);
  });
  thead.appendChild(headRow);

  preview.rows.forEach((row) => {
    const tr = document.createElement("tr");
    indexes.forEach((index) => {
      const td = document.createElement("td");
      td.textContent = row[index] || "";
      tr.appendChild(td);
    });
    tbody.appendChild(tr);
  });
}

function renderSheets(sheets) {
  els.sheetList.innerHTML = "";
  state.selectedSheets = new Set(els.abas.value.split(",").map((item) => item.trim()).filter(Boolean));

  sheets.forEach((sheet) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "sheet-chip";
    button.textContent = sheet;
    if (state.selectedSheets.has(sheet)) {
      button.classList.add("selected");
    }
    button.addEventListener("click", () => {
      if (state.selectedSheets.has(sheet)) {
        state.selectedSheets.delete(sheet);
      } else {
        state.selectedSheets.add(sheet);
      }
      els.abas.value = Array.from(state.selectedSheets).join(", ");
      renderSheets(sheets);
    });
    els.sheetList.appendChild(button);
  });
}

async function refreshStatus() {
  try {
    const data = await api("/api/status");
    state.defaults = data.defaults || state.defaults;
    state.botRunning = Boolean(data.running);

    if (!els.entrada.value && state.defaults.entrada) {
      els.entrada.value = state.defaults.entrada;
    }
    if (!els.servicos.value && state.defaults.servicos) {
      els.servicos.value = state.defaults.servicos;
    }

    els.serverStatus.textContent = "Servidor local ativo";
    els.botStatus.textContent = data.running ? `Bot aberto${data.pid ? ` (${data.pid})` : ""}` : "Bot parado";
    els.botStatus.classList.toggle("muted", !data.running);
    els.log.textContent = data.log || els.log.textContent;

    $("#ready-bot").disabled = !data.running || data.ready;
    $("#close-bot").disabled = !data.running;
    $("#stop-bot").disabled = !data.running;
    $("#start-bot").disabled = !state.prepared || data.running;

    if (data.prepared && !state.prepared) {
      state.prepared = true;
      $("#start-bot").disabled = data.running;
    }

    if (data.running) {
      setStep(data.ready ? 4 : 3);
      els.runSummary.textContent = data.ready ? "Preenchimento liberado." : "Navegador aberto.";
    }
  } catch (error) {
    els.serverStatus.textContent = "Servidor indisponível";
    appendLog(error.message);
  }
}

async function loadSheets() {
  const button = $("#load-sheets");
  setBusy(button, true, "Carregando");
  try {
    const data = await api("/api/sheets", { entrada: els.entrada.value.trim() });
    if (!els.abas.value && data.sheets.includes("Entrada Bot")) {
      els.abas.value = "Entrada Bot";
    }
    renderSheets(data.sheets);
    appendLog(`Abas carregadas: ${data.sheets.length}`);
    setStep(1);
  } catch (error) {
    appendLog(error.message);
  } finally {
    setBusy(button, false);
  }
}

async function prepare() {
  const button = $("#prepare");
  setBusy(button, true, "Preparando");
  try {
    const data = await api("/api/prepare", payload());
    state.prepared = Number(data.totalOperacoes) > 0;
    els.previewSummary.textContent = `${data.totalOperacoes} operações preparadas. CSV: ${data.csvPath}`;
    els.runSummary.textContent = state.prepared ? "Prévia pronta para revisão." : "Nenhuma linha ativa para cadastrar.";
    renderPreview(data.preview);
    $("#start-bot").disabled = !state.prepared;
    setStep(2);
    appendLog((data.stdout || "").trim() || "Prévia gerada.");
    if (data.warnings && data.warnings.length) {
      appendLog(`Avisos: ${data.warnings.slice(0, 8).join(" | ")}`);
    }
  } catch (error) {
    appendLog(error.message);
  } finally {
    setBusy(button, false);
  }
}

async function startBot() {
  const button = $("#start-bot");
  setBusy(button, true, "Abrindo");
  try {
    const data = await api("/api/start", {
      url: "https://sistema.soloecia.com.br/pedido",
      limite: Number(els.limite.value || 0),
    });
    els.runSummary.textContent = `Navegador aberto. Processo ${data.pid}.`;
    setStep(3);
    appendLog("Navegador aberto. Preencha os dados manuais no sistema.");
    await refreshStatus();
  } catch (error) {
    appendLog(error.message);
  } finally {
    setBusy(button, false);
  }
}

async function readyBot() {
  const button = $("#ready-bot");
  setBusy(button, true, "Iniciando");
  try {
    await api("/api/ready", {});
    els.runSummary.textContent = "Preenchimento em andamento.";
    setStep(4);
    appendLog("Sinal enviado para começar o preenchimento.");
    await refreshStatus();
  } catch (error) {
    appendLog(error.message);
  } finally {
    setBusy(button, false);
  }
}

async function closeBot() {
  try {
    await api("/api/close", {});
    appendLog("Fechamento solicitado.");
    await refreshStatus();
  } catch (error) {
    appendLog(error.message);
  }
}

async function stopBot() {
  try {
    await api("/api/stop", {});
    appendLog("Processo interrompido.");
    await refreshStatus();
  } catch (error) {
    appendLog(error.message);
  }
}

function bindEvents() {
  $("#use-model").addEventListener("click", () => {
    els.entrada.value = state.defaults.entrada || els.entrada.value;
    els.abas.value = "Entrada Bot";
    state.selectedSheets = new Set(["Entrada Bot"]);
    els.modo.value = "agrupar";
    appendLog("Modelo novo selecionado.");
  });

  $("#use-legacy").addEventListener("click", () => {
    els.entrada.value = state.defaults.entradaAntiga || els.entrada.value;
    els.abas.value = "";
    els.modo.value = "agrupar";
    appendLog("Planilha antiga selecionada.");
  });

  $("#load-sheets").addEventListener("click", loadSheets);
  $("#prepare").addEventListener("click", prepare);
  $("#start-bot").addEventListener("click", startBot);
  $("#ready-bot").addEventListener("click", readyBot);
  $("#close-bot").addEventListener("click", closeBot);
  $("#stop-bot").addEventListener("click", stopBot);
}

async function init() {
  bindEvents();
  await refreshStatus();
  if (els.entrada.value) {
    loadSheets();
  }
  setInterval(refreshStatus, 1800);
}

init();
