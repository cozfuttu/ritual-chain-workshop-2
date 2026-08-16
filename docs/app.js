const markets = [
  {
    id: 1,
    asset: "ETH",
    icon: "◆",
    accent: "#b7bcff",
    question: "Will ETH/USD be at least <b>$4,000</b> when this market resolves?",
    plainQuestion: "Will ETH/USD be at least $4,000 when this market resolves?",
    state: "open",
    yes: 7.85,
    no: 4.55,
    resolvesAt: Date.now() + 239_000,
    oracle: "TEE · price feed",
  },
  {
    id: 2,
    asset: "BTC",
    icon: "₿",
    accent: "#f2b668",
    question: "Will BTC/USD trade above <b>$100,000</b> at resolution?",
    plainQuestion: "Will BTC/USD trade above $100,000 at resolution?",
    state: "scheduled",
    yes: 18.2,
    no: 12.7,
    resolvesAt: Date.now() + 1_180_000,
    oracle: "TEE · price feed",
  },
  {
    id: 3,
    asset: "SOL",
    icon: "≋",
    accent: "#92e8ca",
    question: "Did SOL/USD close at or above <b>$200</b>?",
    plainQuestion: "Did SOL/USD close at or above $200?",
    state: "resolved",
    yes: 21.4,
    no: 9.5,
    observed: "$203.18",
    result: "YES",
    oracle: "TEE · price feed",
  },
];

let selectedBet = { marketId: 1, side: "yes" };
let currentFilter = "all";
let toastTimer;

const grid = document.querySelector("#market-grid");
const betModal = document.querySelector("#bet-modal");
const createModal = document.querySelector("#create-modal");
const betForm = document.querySelector("#bet-form");
const createForm = document.querySelector("#create-form");

function probability(market) {
  const total = market.yes + market.no;
  return total === 0 ? 50 : Math.round((market.yes / total) * 100);
}

function formatPool(market) {
  return `${(market.yes + market.no).toFixed(2)} RITUAL`;
}

function formatCountdown(timestamp) {
  if (!timestamp) return "Resolved";
  const seconds = Math.max(0, Math.floor((timestamp - Date.now()) / 1000));
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`;
}

function stateLabel(state) {
  return state === "open" ? "Open" : state === "scheduled" ? "Scheduled" : "Resolved";
}

function marketCard(market) {
  const chance = probability(market);
  const state = stateLabel(market.state);
  const interaction = market.state === "open"
    ? `<div class="market-actions">
        <button class="bet-button bet-yes" type="button" data-bet="yes" data-market="${market.id}"><span>YES</span><strong>${chance}¢</strong></button>
        <button class="bet-button bet-no" type="button" data-bet="no" data-market="${market.id}"><span>NO</span><strong>${100 - chance}¢</strong></button>
      </div>`
    : market.state === "resolved"
      ? `<div class="resolution-result"><span>Resolved ${market.result}</span><strong>${market.observed}</strong></div>`
      : "";

  return `<article class="market-card" data-state="${market.state}" data-market-card="${market.id}">
    <div class="market-card-head">
      <div class="asset-icon" style="color:${market.accent}" aria-hidden="true">${market.icon}</div>
      <span class="market-id">${market.asset} · #0${market.id}</span>
      <span class="state-badge state-${market.state}"><i></i>${state}</span>
    </div>
    <h3>${market.question}</h3>
    <div class="mini-probability">
      <div class="mini-probability-head"><span>YES probability</span><strong>${chance}%</strong></div>
      <div class="probability-track"><span style="width:${chance}%"></span></div>
    </div>
    <div class="market-meta">
      <div><span>Total pool</span><strong>${formatPool(market)}</strong></div>
      <div><span>${market.state === "resolved" ? "Status" : "Resolves in"}</span><strong data-countdown="${market.id}">${formatCountdown(market.resolvesAt)}</strong></div>
    </div>
    ${interaction}
  </article>`;
}

function renderMarkets() {
  const visible = markets.filter((market) => currentFilter === "all" || market.state === currentFilter);
  grid.innerHTML = visible.length
    ? visible.map(marketCard).join("")
    : `<div class="empty-state">No markets in this state yet.</div>`;
  bindBetButtons();
  updateHero();
  document.querySelector("#active-market-count").textContent = String(markets.filter((market) => market.state !== "resolved").length).padStart(2, "0");
}

function updateHero() {
  const market = markets[0];
  const chance = probability(market);
  document.querySelector("#hero-probability").textContent = `${chance}%`;
  document.querySelector("#hero-probability-bar").style.width = `${chance}%`;
  document.querySelector("#hero-pool").textContent = formatPool(market);
  document.querySelector("#hero-yes-price").textContent = `${chance}¢`;
  document.querySelector("#hero-no-price").textContent = `${100 - chance}¢`;
}

function bindBetButtons() {
  document.querySelectorAll("[data-bet]").forEach((button) => {
    button.addEventListener("click", () => openBet(Number(button.dataset.market), button.dataset.bet));
  });
}

function openBet(marketId, side) {
  const market = markets.find((item) => item.id === marketId);
  if (!market) return;
  selectedBet = { marketId, side };
  document.querySelector("#bet-modal-title").textContent = `Bet ${side.toUpperCase()}`;
  document.querySelector("#bet-market-question").textContent = market.plainQuestion;
  document.querySelector("#bet-side-preview").textContent = side.toUpperCase();
  document.querySelector("#bet-side-preview").style.color = side === "yes" ? "var(--lime)" : "var(--coral)";
  document.querySelector("#confirm-bet").textContent = `Place demo ${side.toUpperCase()} bet`;
  betModal.showModal();
}

function showToast(title, copy) {
  const toast = document.querySelector("#toast");
  document.querySelector("#toast-title").textContent = title;
  document.querySelector("#toast-copy").textContent = copy;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 3600);
}

document.querySelectorAll(".filter-tab").forEach((button) => {
  button.addEventListener("click", () => {
    currentFilter = button.dataset.filter;
    document.querySelectorAll(".filter-tab").forEach((item) => item.classList.toggle("active", item === button));
    renderMarkets();
  });
});

document.querySelectorAll("[data-amount]").forEach((button) => {
  button.addEventListener("click", () => {
    document.querySelector("#bet-amount").value = button.dataset.amount;
  });
});

betForm.addEventListener("submit", (event) => {
  const submitter = event.submitter;
  if (!submitter || submitter.value === "cancel") return;
  event.preventDefault();
  const amount = Number(document.querySelector("#bet-amount").value);
  if (!Number.isFinite(amount) || amount <= 0) return;

  const market = markets.find((item) => item.id === selectedBet.marketId);
  if (!market) return;
  market[selectedBet.side] += amount;
  betModal.close();
  renderMarkets();
  showToast(
    `Demo ${selectedBet.side.toUpperCase()} bet placed`,
    `${amount.toFixed(2)} RITUAL added locally. No wallet transaction was sent.`,
  );
});

document.querySelector("#create-market-button").addEventListener("click", () => createModal.showModal());

createForm.addEventListener("input", () => {
  const data = new FormData(createForm);
  document.querySelector("#rule-comparator").textContent = data.get("comparator");
  document.querySelector("#rule-target").textContent = data.get("target") || "—";
});

createForm.addEventListener("submit", (event) => {
  const submitter = event.submitter;
  if (!submitter || submitter.value === "cancel") return;
  event.preventDefault();
  const data = new FormData(createForm);
  const target = Number(data.get("target"));
  const comparator = String(data.get("comparator"));
  const id = Math.max(...markets.map((market) => market.id)) + 1;
  const plainQuestion = String(data.get("question"));
  markets.unshift({
    id,
    asset: "NEW",
    icon: "✦",
    accent: "#d9ff43",
    question: plainQuestion.replace(/([$€£]?\d[\d,.]*)/, "<b>$1</b>"),
    plainQuestion,
    state: "open",
    yes: 0,
    no: 0,
    resolvesAt: Date.now() + 900_000,
    oracle: String(data.get("oracle")),
    target,
    comparator,
  });
  currentFilter = "all";
  document.querySelectorAll(".filter-tab").forEach((item) => item.classList.toggle("active", item.dataset.filter === "all"));
  createModal.close();
  renderMarkets();
  document.querySelector("#markets").scrollIntoView({ behavior: "smooth" });
  showToast("Demo market created", "The immutable rule was added to this browser session.");
});

document.querySelector("#wallet-button").addEventListener("click", (event) => {
  const button = event.currentTarget;
  button.classList.toggle("connected");
  button.lastChild.textContent = button.classList.contains("connected") ? " 0x7a4…91F" : " Connect wallet";
  showToast(
    button.classList.contains("connected") ? "Demo wallet connected" : "Demo wallet disconnected",
    "Wallet actions remain simulated until a live testnet contract is available.",
  );
});

document.querySelector("#network-info").addEventListener("click", () => {
  showToast("Ritual testnet unavailable", "The interface is interactive, but all state changes stay in your browser.");
});

document.querySelectorAll(".modal").forEach((modal) => {
  modal.addEventListener("click", (event) => {
    if (event.target === modal) modal.close();
  });
});

setInterval(() => {
  markets.forEach((market) => {
    document.querySelectorAll(`[data-countdown="${market.id}"]`).forEach((node) => {
      node.textContent = formatCountdown(market.resolvesAt);
    });
  });
  document.querySelector("#hero-countdown").textContent = formatCountdown(markets.find((market) => market.id === 1)?.resolvesAt);
}, 1_000);

renderMarkets();
