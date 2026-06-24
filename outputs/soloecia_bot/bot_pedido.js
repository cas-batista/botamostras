const fs = require("fs");
const path = require("path");
const readline = require("readline");
const { chromium } = require("playwright");

const DEFAULT_URL = "https://sistema.soloecia.com.br/pedido";

const FIELD_LABELS = {
  tipo: "Tipo",
  servico: "Serviço",
  convenio: "Convênio",
  nome_amostra: "Nome da Amostra",
  numero_inicial: "Nº Inicial",
  quantidade: "Qtde",
  talhao: "Talhão",
  area: "Área",
  profundidade: "Profundidade",
  profundidade2: "Profundidade 2",
  cultura: "Cultura a ser implantada",
};

const FIELD_ORDER = {
  tipo: 0,
  servico: 1,
  convenio: 2,
  nome_amostra: 3,
  numero_inicial: 4,
  quantidade: 5,
  talhao: 6,
  area: 7,
  profundidade: 8,
  profundidade2: 9,
  cultura: 10,
};

function parseArgs(argv) {
  const args = {
    dados: "",
    url: DEFAULT_URL,
    config: "",
    limite: 0,
    inicio: 1,
    dryRun: false,
    slowMo: 80,
    readyFile: "",
    closeFile: "",
  };

  for (let index = 2; index < argv.length; index += 1) {
    const arg = argv[index];
    const next = argv[index + 1];
    if (arg === "--dados") {
      args.dados = next;
      index += 1;
    } else if (arg === "--url") {
      args.url = next;
      index += 1;
    } else if (arg === "--config") {
      args.config = next;
      index += 1;
    } else if (arg === "--limite") {
      args.limite = Number(next || 0);
      index += 1;
    } else if (arg === "--inicio") {
      args.inicio = Number(next || 1);
      index += 1;
    } else if (arg === "--slow-mo") {
      args.slowMo = Number(next || 0);
      index += 1;
    } else if (arg === "--ready-file") {
      args.readyFile = next;
      index += 1;
    } else if (arg === "--close-file") {
      args.closeFile = next;
      index += 1;
    } else if (arg === "--dry-run") {
      args.dryRun = true;
    }
  }

  if (!args.dados) {
    throw new Error("Informe --dados caminho\\para\\amostras_preparadas.json");
  }

  return args;
}

function loadJson(filePath, fallback = {}) {
  if (!filePath || !fs.existsSync(filePath)) {
    return fallback;
  }
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function normalize(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function formatOperation(operation, index) {
  const depths = [operation.profundidade, operation.profundidade2].filter(Boolean).join(" / ");
  return [
    `#${index}`,
    operation.tipo || "(tipo vazio)",
    operation.servico || "(servico vazio)",
    operation.nome_amostra,
    `ini=${operation.numero_inicial}`,
    `qtd=${operation.quantidade}`,
    operation.talhao ? `talhao=${operation.talhao}` : "",
    depths ? `prof=${depths}` : "",
  ].filter(Boolean).join(" | ");
}

function askEnter(message) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(message, () => {
      rl.close();
      resolve();
    });
  });
}

async function waitForFile(filePath, message) {
  if (!filePath) {
    return;
  }
  console.log(message);
  while (!fs.existsSync(filePath)) {
    await new Promise((resolve) => setTimeout(resolve, 800));
  }
}

async function findBySelector(page, selector) {
  if (!selector) {
    return null;
  }
  const locator = page.locator(selector).first();
  try {
    await locator.waitFor({ state: "attached", timeout: 1500 });
    const handle = await locator.elementHandle();
    return handle;
  } catch {
    return null;
  }
}

async function findControlByLabel(page, labelText) {
  const handle = await page.evaluateHandle((wantedLabel) => {
    const normalizeText = (value) => String(value || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, " ")
      .trim()
      .replace(/\s+/g, " ");

    const wanted = normalizeText(wantedLabel);
    const visible = (element) => {
      if (!element) return false;
      const style = window.getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return style.display !== "none"
        && style.visibility !== "hidden"
        && rect.width > 0
        && rect.height > 0
        && element.getAttribute("type") !== "hidden";
    };

    const directText = (element) => Array.from(element.childNodes)
      .filter((node) => node.nodeType === Node.TEXT_NODE)
      .map((node) => node.textContent)
      .join(" ");

    const isLabelCandidate = (element) => {
      const rawText = directText(element).trim() || String(element.textContent || "").trim();
      if (!rawText || rawText.length > 90) return false;
      const normalized = normalizeText(rawText.replace("*", ""));
      return normalized === wanted;
    };

    const controlsIn = (root, labelElement) => Array.from(root.querySelectorAll("input, select, textarea, [contenteditable='true']"))
      .filter(visible)
      .filter((control) => {
        if (labelElement.contains(control)) return true;
        return Boolean(labelElement.compareDocumentPosition(control) & Node.DOCUMENT_POSITION_FOLLOWING);
      });

    const candidates = Array.from(document.querySelectorAll("label, span, div, td, th"))
      .filter(visible)
      .filter(isLabelCandidate);

    for (const label of candidates) {
      const forId = label.getAttribute("for");
      if (forId) {
        const byId = document.getElementById(forId);
        if (visible(byId)) return byId;
      }

      let root = label;
      for (let level = 0; level < 5 && root; level += 1) {
        const controls = controlsIn(root, label);
        if (controls.length === 1) return controls[0];
        if (controls.length > 1 && level <= 2) return controls[0];
        root = root.parentElement;
      }
    }

    return null;
  }, labelText);

  const element = handle.asElement();
  if (!element) {
    await handle.dispose();
  }
  return element;
}

async function findControlByOrder(page, fieldKey) {
  const index = FIELD_ORDER[fieldKey];
  if (index === undefined) {
    return null;
  }

  const handle = await page.evaluateHandle((controlIndex) => {
    const normalizeText = (value) => String(value || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, " ")
      .trim()
      .replace(/\s+/g, " ");

    const visible = (element) => {
      if (!element) return false;
      const style = window.getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return style.display !== "none"
        && style.visibility !== "hidden"
        && rect.width > 0
        && rect.height > 0
        && element.getAttribute("type") !== "hidden";
    };

    const textNodes = Array.from(document.querySelectorAll("legend, h1, h2, h3, h4, span, div"))
      .filter(visible);
    const start = textNodes.find((element) => normalizeText(element.textContent) === "DADOS DO PEDIDO");
    const end = textNodes.find((element) => normalizeText(element.textContent) === "DADOS DE FATURAMENTO");
    const controls = Array.from(document.querySelectorAll("input, select, textarea, [contenteditable='true']"))
      .filter(visible)
      .filter((control) => {
        const afterStart = !start || Boolean(start.compareDocumentPosition(control) & Node.DOCUMENT_POSITION_FOLLOWING);
        const beforeEnd = !end || Boolean(control.compareDocumentPosition(end) & Node.DOCUMENT_POSITION_FOLLOWING);
        return afterStart && beforeEnd;
      });

    return controls[controlIndex] || null;
  }, index);

  const element = handle.asElement();
  if (!element) {
    await handle.dispose();
  }
  return element;
}

async function getControl(page, config, fieldKey) {
  const selector = config.selectors && config.selectors[fieldKey];
  let control = await findBySelector(page, selector);
  if (control) {
    return control;
  }

  control = await findControlByLabel(page, FIELD_LABELS[fieldKey] || fieldKey);
  if (control) {
    return control;
  }

  control = await findControlByOrder(page, fieldKey);
  if (control) {
    return control;
  }

  throw new Error(`Nao encontrei o campo "${FIELD_LABELS[fieldKey] || fieldKey}". Ajuste config.json/selectors.`);
}

async function waitEnabled(control, label) {
  try {
    await control.waitForElementState("enabled", { timeout: 12000 });
  } catch {
    throw new Error(`Campo "${label}" nao ficou habilitado para preenchimento.`);
  }
}

async function setSelectOrCombo(page, control, value, label) {
  const text = String(value || "").trim();
  await waitEnabled(control, label);
  const tag = await control.evaluate((element) => element.tagName.toLowerCase());

  if (tag === "select") {
    const selected = await control.evaluate((select, desired) => {
      const normalizeText = (value) => String(value || "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, " ")
        .trim()
        .replace(/\s+/g, " ");

      const desiredNorm = normalizeText(desired);
      const options = Array.from(select.options);
      const option = options.find((item) => normalizeText(item.textContent) === desiredNorm)
        || options.find((item) => normalizeText(item.value) === desiredNorm)
        || options.find((item) => normalizeText(item.textContent).includes(desiredNorm))
        || options.find((item) => desiredNorm.includes(normalizeText(item.textContent)));

      if (!option) {
        return "";
      }

      select.value = option.value;
      select.dispatchEvent(new Event("input", { bubbles: true }));
      select.dispatchEvent(new Event("change", { bubbles: true }));
      return option.textContent || option.value;
    }, text);

    if (!selected) {
      throw new Error(`Opcao "${text}" nao encontrada em "${label}".`);
    }
    return;
  }

  await control.click();
  try {
    await control.fill(text);
  } catch {
    await page.keyboard.type(text);
  }
  await page.waitForTimeout(250);
  await page.keyboard.press("Enter");
}

async function fillInput(control, value, label) {
  await waitEnabled(control, label);
  const text = value === undefined || value === null ? "" : String(value);
  const tag = await control.evaluate((element) => element.tagName.toLowerCase());
  if (tag === "select") {
    await setSelectOrCombo(null, control, text, label);
    return;
  }
  await control.fill(text);
}

async function clickAdicionar(page, config) {
  const selector = config.selectors && config.selectors.adicionar;
  if (selector) {
    await page.locator(selector).first().click();
    return;
  }

  const button = page.getByRole("button", { name: /Adicionar/i }).first();
  try {
    await button.click({ timeout: 4000 });
    return;
  } catch {
    await page.locator("text=Adicionar").last().click();
  }
}

async function fillOperation(page, config, operation) {
  const waitAfterSelectMs = config.waitAfterSelectMs ?? 700;
  const waitAfterAddMs = config.waitAfterAddMs ?? 900;

  await setSelectOrCombo(page, await getControl(page, config, "tipo"), operation.tipo, "Tipo");
  await page.waitForTimeout(waitAfterSelectMs);

  await setSelectOrCombo(page, await getControl(page, config, "servico"), operation.servico, "Serviço");
  await page.waitForTimeout(waitAfterSelectMs);

  if (operation.convenio) {
    await setSelectOrCombo(page, await getControl(page, config, "convenio"), operation.convenio, "Convênio");
    await page.waitForTimeout(waitAfterSelectMs);
  }

  await fillInput(await getControl(page, config, "nome_amostra"), operation.nome_amostra, "Nome da Amostra");
  await fillInput(await getControl(page, config, "numero_inicial"), operation.numero_inicial, "Nº Inicial");
  await fillInput(await getControl(page, config, "quantidade"), operation.quantidade || 1, "Qtde");
  await fillInput(await getControl(page, config, "talhao"), operation.talhao || "", "Talhão");
  await fillInput(await getControl(page, config, "area"), operation.area || "", "Área");
  await fillInput(await getControl(page, config, "profundidade"), operation.profundidade || "", "Profundidade");
  await fillInput(await getControl(page, config, "profundidade2"), operation.profundidade2 || "", "Profundidade 2");
  await fillInput(await getControl(page, config, "cultura"), operation.cultura || "", "Cultura a ser implantada");

  await clickAdicionar(page, config);
  await page.waitForTimeout(waitAfterAddMs);
}

async function main() {
  const args = parseArgs(process.argv);
  const payload = loadJson(args.dados);
  const config = loadJson(args.config || path.join(__dirname, "config.exemplo.json"), {});
  let operations = payload.operations || [];

  if (args.inicio > 1) {
    operations = operations.slice(args.inicio - 1);
  }
  if (args.limite > 0) {
    operations = operations.slice(0, args.limite);
  }

  console.log(`Operacoes carregadas: ${operations.length}`);
  operations.slice(0, 15).forEach((operation, index) => {
    console.log(formatOperation(operation, args.inicio + index));
  });
  if (operations.length > 15) {
    console.log(`... mais ${operations.length - 15} operacoes`);
  }

  if (args.dryRun) {
    console.log("Dry-run encerrado: navegador nao foi aberto.");
    return;
  }

  const browser = await chromium.launch({
    headless: false,
    slowMo: args.slowMo,
  });
  const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
  await page.goto(args.url, { waitUntil: "domcontentloaded" });

  if (args.readyFile) {
    await waitForFile(
      args.readyFile,
      "\nFaça login, abra a tela Cadastro - Pedidos e preencha os dados manuais. " +
      "Depois clique em Começar preenchimento na tela do painel local."
    );
  } else {
    await askEnter(
      "\nFaça login, abra a tela Cadastro - Pedidos e preencha os dados manuais. " +
      "Quando o cursor estiver pronto em Dados do Pedido, pressione ENTER aqui para adicionar as amostras..."
    );
  }

  for (let index = 0; index < operations.length; index += 1) {
    const operationNumber = args.inicio + index;
    const operation = operations[index];
    console.log(`Adicionando ${formatOperation(operation, operationNumber)}`);
    await fillOperation(page, config, operation);
  }

  console.log("\nPronto: as amostras foram adicionadas. Revise a lista no sistema e clique em Salvar manualmente.");
  if (args.closeFile) {
    await waitForFile(
      args.closeFile,
      "Quando terminar a revisão, você pode fechar o navegador pelo painel local."
    );
  } else {
    await askEnter("Pressione ENTER aqui apenas quando quiser fechar o navegador do bot...");
  }
  await browser.close();
}

main().catch((error) => {
  console.error("\nErro no bot:");
  console.error(error && error.stack ? error.stack : error);
  process.exit(1);
});
