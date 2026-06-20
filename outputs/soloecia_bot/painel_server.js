const fs = require("fs");
const http = require("http");
const path = require("path");
const { spawn } = require("child_process");

const PORT = Number(process.env.SOLOECIA_BOT_PORT || 17890);
const BOT_DIR = __dirname;
const OUTPUTS_DIR = path.resolve(BOT_DIR, "..");
const ROOT_DIR = path.resolve(OUTPUTS_DIR, "..");
const UI_DIR = path.join(BOT_DIR, "ui");
const PYTHON_EXE = "C:\\Users\\comer\\.cache\\codex-runtimes\\codex-primary-runtime\\dependencies\\python\\python.exe";
const PYTHON_PACKAGES = "C:\\Users\\comer\\.cache\\codex-runtimes\\codex-primary-runtime\\dependencies\\python";
const NODE_MODULES = "C:\\Users\\comer\\.cache\\codex-runtimes\\codex-primary-runtime\\dependencies\\node\\node_modules";
const DEFAULT_ENTRY = path.join(OUTPUTS_DIR, "Modelo Entrada Amostras Bot.xlsx");
const LEGACY_ENTRY = "C:\\Users\\comer\\Downloads\\PLANILHA ENTRADA AMOSTRAS (3).xlsx";
const BOT_DATA_JSON = path.join(BOT_DIR, "amostras_preparadas.json");
const BOT_DATA_CSV = path.join(BOT_DIR, "amostras_preparadas.csv");
const READY_FILE = path.join(BOT_DIR, ".bot_ready");
const CLOSE_FILE = path.join(BOT_DIR, ".bot_close");
const LOG_FILE = path.join(BOT_DIR, "painel_bot.log");

const state = {
  botProcess: null,
  botStartedAt: null,
  prepared: null,
};

function findServicesWorkbook() {
  const base = "C:\\Users\\comer\\OneDrive\\Documentos";
  try {
    const matches = fs.readdirSync(base)
      .filter((name) => /^Servi.*\.xlsx$/i.test(name))
      .map((name) => path.join(base, name));
    return matches[0] || "";
  } catch {
    return "";
  }
}

function envWithRuntime() {
  return {
    ...process.env,
    PYTHONPATH: `${PYTHON_PACKAGES};${process.env.PYTHONPATH || ""}`,
    PYTHONIOENCODING: "utf-8",
    NODE_PATH: `${NODE_MODULES};${process.env.NODE_PATH || ""}`,
  };
}

function safeUnlink(filePath) {
  try {
    fs.unlinkSync(filePath);
  } catch {
    // File already absent.
  }
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 8 * 1024 * 1024) {
        reject(new Error("Requisicao muito grande."));
      }
    });
    req.on("end", () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (error) {
        reject(error);
      }
    });
    req.on("error", reject);
  });
}

function runProcess(command, args, options = {}) {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd: BOT_DIR,
      env: envWithRuntime(),
      windowsHide: true,
      ...options,
    });

    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
    });
    child.on("close", (code) => {
      resolve({ code, stdout, stderr });
    });
  });
}

function parseCsvLine(line) {
  const cells = [];
  let current = "";
  let inQuotes = false;

  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    const next = line[index + 1];
    if (char === '"' && inQuotes && next === '"') {
      current += '"';
      index += 1;
    } else if (char === '"') {
      inQuotes = !inQuotes;
    } else if (char === "," && !inQuotes) {
      cells.push(current);
      current = "";
    } else {
      current += char;
    }
  }
  cells.push(current);
  return cells;
}

function readCsvPreview(filePath, maxRows = 25) {
  if (!fs.existsSync(filePath)) {
    return { headers: [], rows: [] };
  }
  const raw = fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
  const lines = raw.split(/\r?\n/).filter((line) => line.trim());
  if (!lines.length) {
    return { headers: [], rows: [] };
  }
  const headers = parseCsvLine(lines[0]);
  const rows = lines.slice(1, maxRows + 1).map((line) => parseCsvLine(line));
  return { headers, rows };
}

function csvEscape(value) {
  const text = value === undefined || value === null ? "" : String(value);
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function writeOperationsCsv(filePath, operations) {
  const columns = [
    "aba",
    "tipo",
    "servico",
    "convenio",
    "nome_amostra",
    "numero_inicial",
    "quantidade",
    "talhao",
    "area",
    "profundidade",
    "profundidade2",
    "cultura",
    "codigos",
  ];
  const lines = [columns.join(",")];
  operations.forEach((operation) => {
    const row = columns.map((column) => {
      if (column === "codigos" && Array.isArray(operation.codigos)) {
        return csvEscape(operation.codigos.join(", "));
      }
      return csvEscape(operation[column]);
    });
    lines.push(row.join(","));
  });
  fs.writeFileSync(filePath, `\uFEFF${lines.join("\r\n")}\r\n`, "utf8");
}

function sanitizeOperation(operation, index) {
  const quantidade = Math.max(1, Number.parseInt(operation.quantidade || 1, 10) || 1);
  return {
    aba: String(operation.aba || "Conferencia"),
    tipo: String(operation.tipo || "").trim(),
    servico: String(operation.servico || "").trim(),
    convenio: String(operation.convenio || "Nenhum").trim(),
    nome_amostra: String(operation.nome_amostra || "").trim(),
    numero_inicial: String(operation.numero_inicial || "1").trim(),
    quantidade,
    talhao: String(operation.talhao || "").trim(),
    area: String(operation.area || "").trim(),
    profundidade: String(operation.profundidade || "").trim(),
    profundidade2: String(operation.profundidade2 || "").trim(),
    cultura: String(operation.cultura || "").trim(),
    codigos: Array.isArray(operation.codigos) ? operation.codigos : [],
    ordem_conferencia: index + 1,
  };
}

function getLogTail(maxChars = 8000) {
  if (!fs.existsSync(LOG_FILE)) {
    return "";
  }
  const raw = fs.readFileSync(LOG_FILE, "utf8");
  return raw.slice(Math.max(0, raw.length - maxChars));
}

function staticResponse(req, res) {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  let target = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
  target = target.replace(/\\/g, "/");
  const filePath = path.resolve(UI_DIR, target);

  if (!filePath.startsWith(UI_DIR) || !fs.existsSync(filePath)) {
    res.writeHead(404);
    res.end("Not found");
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  const type = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".svg": "image/svg+xml; charset=utf-8",
  }[ext] || "application/octet-stream";

  res.writeHead(200, { "Content-Type": type });
  fs.createReadStream(filePath).pipe(res);
}

async function listSheets(payload) {
  const entrada = payload.entrada || DEFAULT_ENTRY;
  const result = await runProcess(PYTHON_EXE, [
    path.join(BOT_DIR, "listar_abas.py"),
    "--entrada", entrada,
  ]);

  if (result.code !== 0) {
    throw new Error(result.stderr || result.stdout || "Falha ao listar abas.");
  }
  return JSON.parse(result.stdout);
}

async function prepare(payload) {
  const args = [
    path.join(BOT_DIR, "preparar_amostras.py"),
    "--entrada", payload.entrada || DEFAULT_ENTRY,
    "--servicos", payload.servicos || findServicesWorkbook(),
    "--saida-json", BOT_DATA_JSON,
    "--saida-csv", BOT_DATA_CSV,
    "--tipo-padrao", payload.tipoPadrao || "Solo",
    "--convenio-padrao", payload.convenioPadrao || "Nenhum",
    "--nome-padrao", payload.nomePadrao || "Amostra",
    "--modo", payload.modo || "agrupar",
  ];

  if (payload.servicoPadrao) {
    args.push("--servico-padrao", payload.servicoPadrao);
  }
  if (payload.abas) {
    args.push("--abas", payload.abas);
  }
  if (Number(payload.limite) > 0) {
    args.push("--limite", String(Number(payload.limite)));
  }

  const result = await runProcess(PYTHON_EXE, args);
  if (result.code !== 0) {
    throw new Error(result.stderr || result.stdout || "Falha ao preparar planilha.");
  }

  const prepared = JSON.parse(fs.readFileSync(BOT_DATA_JSON, "utf8"));
  state.prepared = {
    at: new Date().toISOString(),
    entrada: payload.entrada || DEFAULT_ENTRY,
    abas: payload.abas || "",
    total: prepared.total_operacoes || 0,
  };

  return {
    stdout: result.stdout,
    totalOperacoes: prepared.total_operacoes || 0,
    totalDiretas: prepared.total_operacoes_diretas || 0,
    warnings: prepared.warnings || [],
    operations: prepared.operations || [],
    preview: readCsvPreview(BOT_DATA_CSV),
    csvPath: BOT_DATA_CSV,
    jsonPath: BOT_DATA_JSON,
  };
}

function saveReview(payload) {
  const operations = Array.isArray(payload.operations) ? payload.operations : [];
  const sanitized = operations.map(sanitizeOperation).filter((operation) => operation.tipo && operation.servico && operation.nome_amostra);
  const warnings = [];

  if (!sanitized.length) {
    throw new Error("Nenhuma linha conferida para salvar.");
  }

  sanitized.forEach((operation, index) => {
    if (!operation.numero_inicial) {
      warnings.push(`Linha ${index + 1}: numero inicial vazio; usando 1.`);
      operation.numero_inicial = "1";
    }
    if (!operation.convenio) {
      operation.convenio = "Nenhum";
    }
  });

  const payloadOut = {
    entrada: payload.entrada || "conferencia_manual",
    servicos: payload.servicos || "",
    modo: "conferencia",
    total_linhas_lidas: sanitized.length,
    total_operacoes_diretas: sanitized.length,
    total_operacoes: sanitized.length,
    warnings,
    operations: sanitized,
  };

  fs.writeFileSync(BOT_DATA_JSON, JSON.stringify(payloadOut, null, 2), "utf8");
  writeOperationsCsv(BOT_DATA_CSV, sanitized);
  state.prepared = {
    at: new Date().toISOString(),
    entrada: payload.entrada || "conferencia_manual",
    abas: "Conferencia",
    total: sanitized.length,
  };

  return {
    totalOperacoes: sanitized.length,
    warnings,
    preview: readCsvPreview(BOT_DATA_CSV),
    csvPath: BOT_DATA_CSV,
    jsonPath: BOT_DATA_JSON,
  };
}

function startBot(payload) {
  if (state.botProcess && !state.botProcess.killed) {
    throw new Error("O bot ja esta aberto.");
  }
  if (!fs.existsSync(BOT_DATA_JSON)) {
    throw new Error("Gere a previa antes de abrir o navegador.");
  }

  safeUnlink(READY_FILE);
  safeUnlink(CLOSE_FILE);
  fs.writeFileSync(LOG_FILE, "", "utf8");

  const args = [
    path.join(BOT_DIR, "bot_pedido.js"),
    "--dados", BOT_DATA_JSON,
    "--url", payload.url || "https://sistema.soloecia.com.br/pedido",
    "--config", path.join(BOT_DIR, "config.exemplo.json"),
    "--inicio", String(Number(payload.inicio) || 1),
    "--slow-mo", String(Number(payload.slowMo) || 80),
    "--ready-file", READY_FILE,
    "--close-file", CLOSE_FILE,
  ];

  if (Number(payload.limite) > 0) {
    args.push("--limite", String(Number(payload.limite)));
  }

  const logStream = fs.createWriteStream(LOG_FILE, { flags: "a" });
  const child = spawn(process.execPath, args, {
    cwd: BOT_DIR,
    env: envWithRuntime(),
    windowsHide: false,
  });

  child.stdout.pipe(logStream);
  child.stderr.pipe(logStream);
  child.on("exit", (code) => {
    fs.appendFileSync(LOG_FILE, `\n[processo encerrado com codigo ${code}]\n`, "utf8");
    state.botProcess = null;
  });

  state.botProcess = child;
  state.botStartedAt = new Date().toISOString();
  return { pid: child.pid, logPath: LOG_FILE };
}

function markReady() {
  fs.writeFileSync(READY_FILE, new Date().toISOString(), "utf8");
  return { readyFile: READY_FILE };
}

function closeBot() {
  fs.writeFileSync(CLOSE_FILE, new Date().toISOString(), "utf8");
  return { closeFile: CLOSE_FILE };
}

function stopBot() {
  if (state.botProcess) {
    state.botProcess.kill();
    state.botProcess = null;
  }
  safeUnlink(READY_FILE);
  safeUnlink(CLOSE_FILE);
  return { stopped: true };
}

function status() {
  return {
    running: Boolean(state.botProcess),
    pid: state.botProcess ? state.botProcess.pid : null,
    startedAt: state.botStartedAt,
    prepared: state.prepared,
    ready: fs.existsSync(READY_FILE),
    closeRequested: fs.existsSync(CLOSE_FILE),
    log: state.botProcess || state.botStartedAt ? getLogTail() : "",
    defaults: {
      entrada: DEFAULT_ENTRY,
      entradaAntiga: LEGACY_ENTRY,
      servicos: findServicesWorkbook(),
      modeloExiste: fs.existsSync(DEFAULT_ENTRY),
      csvPath: BOT_DATA_CSV,
    },
  };
}

async function apiResponse(req, res) {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  try {
    if (req.method === "GET" && url.pathname === "/api/status") {
      sendJson(res, 200, status());
      return;
    }

    const payload = await readBody(req);
    if (req.method === "POST" && url.pathname === "/api/sheets") {
      sendJson(res, 200, await listSheets(payload));
    } else if (req.method === "POST" && url.pathname === "/api/prepare") {
      sendJson(res, 200, await prepare(payload));
    } else if (req.method === "POST" && url.pathname === "/api/save-review") {
      sendJson(res, 200, saveReview(payload));
    } else if (req.method === "POST" && url.pathname === "/api/start") {
      sendJson(res, 200, startBot(payload));
    } else if (req.method === "POST" && url.pathname === "/api/ready") {
      sendJson(res, 200, markReady());
    } else if (req.method === "POST" && url.pathname === "/api/close") {
      sendJson(res, 200, closeBot());
    } else if (req.method === "POST" && url.pathname === "/api/stop") {
      sendJson(res, 200, stopBot());
    } else {
      sendJson(res, 404, { error: "Endpoint nao encontrado." });
    }
  } catch (error) {
    sendJson(res, 500, { error: error.message || String(error) });
  }
}

const server = http.createServer((req, res) => {
  if (req.url.startsWith("/api/")) {
    apiResponse(req, res);
  } else {
    staticResponse(req, res);
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`Painel do bot: http://127.0.0.1:${PORT}`);
  console.log(`Pasta: ${BOT_DIR}`);
});
