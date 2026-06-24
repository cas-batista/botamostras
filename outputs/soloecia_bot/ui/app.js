const $ = (selector) => document.querySelector(selector);

const state = {
  defaults: {},
  selectedSheets: new Set(),
  prepared: false,
  botRunning: false,
  reviewDirty: false,
  reviewOperations: [],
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

const REVIEW_COLUMNS = [
  ["tipo", "Tipo"],
  ["servico", "Serviço"],
  ["convenio", "Convênio"],
  ["nome_amostra", "Nome da Amostra"],
  ["numero_inicial", "Nº Inicial"],
  ["quantidade", "Qtde"],
  ["talhao", "Talhão"],
  ["area", "Área"],
  ["profundidade", "Profundidade"],
  ["profundidade2", "Profundidade 2"],
  ["cultura", "Cultura"],
  ["aba", "Origem"],
];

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

function normalizeOperations(operations) {
  return (operations || []).map((operation) => ({
    _enabled: operation._enabled !== false,
    aba: operation.aba || "Conferência",
    tipo: operation.tipo || "",
    servico: operation.servico || "",
    convenio: operation.convenio || "Nenhum",
    nome_amostra: operation.nome_amostra || "",
    numero_inicial: operation.numero_inicial || "1",
    quantidade: operation.quantidade || 1,
    talhao: operation.talhao || "",
    area: operation.area || "",
    profundidade: operation.profundidade || "",
    profundidade2: operation.profundidade2 || "",
    cultura: operation.cultura || "",
    codigos: operation.codigos || [],
  }));
}

function reviewedOperations() {
  return state.reviewOperations
    .filter((operation) => operation._enabled !== false)
    .map(({ _enabled, ...operation }) => operation);
}

function setReviewDirty(dirty) {
  state.reviewDirty = dirty;
  $("#save-review").disabled = !state.reviewOperations.length || !dirty;
  $("#add-row").disabled = false;
  if (dirty) {
    state.prepared = false;
    $("#start-bot").disabled = true;
  }
}

function renderReviewTable() {
  const thead = els.previewTable.querySelector("thead");
  const tbody = els.previewTable.querySelector("tbody");
  thead.innerHTML = "";
  tbody.innerHTML = "";

  if (!state.reviewOperations.length) {
    return;
  }

  const headRow = document.createElement("tr");
  ["Usar", ...REVIEW_COLUMNS.map(([, label]) => label)].forEach((label) => {
    const th = document.createElement("th");
    th.textContent = label;
    headRow.appendChild(th);
  });
  thead.appendChild(headRow);

  state.reviewOperations.forEach((operation, rowIndex) => {
    const tr = document.createElement("tr");
    if (operation._enabled === false) {
      tr.classList.add("disabled-row");
    }

    const useCell = document.createElement("td");
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = operation._enabled !== false;
    checkbox.addEventListener("change", () => {
      operation._enabled = checkbox.checked;
      renderReviewTable();
      setReviewDirty(true);
    });
    useCell.appendChild(checkbox);
    tr.appendChild(useCell);

    REVIEW_COLUMNS.forEach(([field]) => {
      const td = document.createElement("td");
      td.contentEditable = "true";
      td.dataset.row = String(rowIndex);
      td.dataset.field = field;
      td.textContent = operation[field] || "";
      td.addEventListener("input", () => {
        state.reviewOperations[rowIndex][field] = td.textContent.trim();
        setReviewDirty(true);
      });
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

    if (data.prepared && !state.prepared && !state.reviewDirty) {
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
    state.reviewOperations = normalizeOperations(data.operations);
    state.prepared = false;
    state.reviewDirty = state.reviewOperations.length > 0;
    els.previewSummary.textContent = `${data.totalOperacoes} operações importadas para conferência. CSV: ${data.csvPath}`;
    els.runSummary.textContent = state.reviewOperations.length ? "Confira e salve antes da automação." : "Nenhuma linha ativa para cadastrar.";
    renderReviewTable();
    $("#add-row").disabled = false;
    $("#save-review").disabled = !state.reviewDirty;
    $("#start-bot").disabled = true;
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

function addReviewRow() {
  const last = state.reviewOperations[state.reviewOperations.length - 1] || {};
  state.reviewOperations.push({
    _enabled: true,
    aba: "Conferência",
    tipo: last.tipo || els.tipoPadrao.value.trim() || "Solo",
    servico: last.servico || els.servicoPadrao.value.trim() || "",
    convenio: last.convenio || els.convenioPadrao.value.trim() || "Nenhum",
    nome_amostra: "",
    numero_inicial: "1",
    quantidade: 1,
    talhao: last.talhao || "",
    area: "",
    profundidade: last.profundidade || "",
    profundidade2: last.profundidade2 || "",
    cultura: last.cultura || "",
    codigos: [],
  });
  renderReviewTable();
  setReviewDirty(true);
  els.previewSummary.textContent = `${state.reviewOperations.length} linhas em conferência.`;
}

async function saveReview() {
  const button = $("#save-review");
  setBusy(button, true, "Salvando");
  try {
    const selected = reviewedOperations();
    const data = await api("/api/save-review", {
      entrada: els.entrada.value.trim(),
      servicos: els.servicos.value.trim(),
      operations: selected,
    });
    state.prepared = Number(data.totalOperacoes) > 0;
    state.reviewDirty = false;
    $("#start-bot").disabled = !state.prepared;
    $("#save-review").disabled = true;
    els.previewSummary.textContent = `${data.totalOperacoes} operações conferidas. CSV: ${data.csvPath}`;
    els.runSummary.textContent = "Conferência salva. Automação liberada.";
    appendLog(`Conferência salva: ${data.totalOperacoes} operações.`);
    if (data.warnings && data.warnings.length) {
      appendLog(`Avisos: ${data.warnings.join(" | ")}`);
    }
  } catch (error) {
    appendLog(error.message);
  } finally {
    setBusy(button, false);
    $("#save-review").disabled = !state.reviewDirty;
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
  $("#add-row").addEventListener("click", addReviewRow);
  $("#save-review").addEventListener("click", saveReview);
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
