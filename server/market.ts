const HOUR = 3600000;
const SYMBOLS = ["BTCUSDT", "ETHUSDT", "BNBUSDT"] as const;
type Symbol = typeof SYMBOLS[number];
export type Series = {
  symbol: Symbol; close: number; high: number; low: number; change: number; closes: number[];
};
export type Market = { end: number; series: Series[]; unavailable: Symbol[] };

function price(input: unknown): number {
  if (typeof input !== "string" || !/^[0-9]+(?:\.[0-9]+)?$/.test(input)) throw new Error("Preço inválido.");
  const p = Number(input);
  if (!Number.isFinite(p) || p <= 0) throw new Error("Preço inválido.");
  return p;
}

// UTC end is exclusive. Ignore the unfinished candle and require 24 consecutive complete hours.
export function summarize(symbol: Symbol, input: unknown, end: number): Series {
  if (!Array.isArray(input) || !Number.isSafeInteger(end) || end % HOUR !== 0) throw new Error("Janela inválida.");
  const start = end - 24 * HOUR;
  const rows = input.filter(r => Array.isArray(r) && r[0] >= start && r[0] < end);
  if (rows.length !== 24) throw new Error("Histórico incompleto.");
  const bars = rows.map((r, i) => {
    const time = start + i * HOUR;
    if (r[0] !== time || r[6] !== time + HOUR - 1) throw new Error("Horário inválido.");
    const [open, high, low, close] = r.slice(1, 5).map(price);
    if (low > Math.min(open, close) || high < Math.max(open, close)) throw new Error("Faixa inválida.");
    return { open, high, low, close };
  });
  const closes = bars.map(b => b.close);
  const close = closes[23];
  const change = 100 * (close / bars[0].open - 1);
  if (!Number.isFinite(change)) throw new Error("Variação inválida.");
  return { symbol, close, high: Math.max(...bars.map(b => b.high)),
    low: Math.min(...bars.map(b => b.low)), change, closes };
}

async function candles(symbol: Symbol): Promise<unknown> {
  const url = "https://data-api.binance.vision/api/v3/klines?symbol=" + symbol + "&interval=1h&limit=26";
  const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error("Mercado indisponível.");
  return response.json();
}

// Cache only the market data. Membership must always be checked independently.
export function createMarket(source = candles, now: () => number = Date.now) {
  let cached: { until: number; end: number; task: Promise<Market> } | undefined;
  return async (): Promise<Market> => {
    const time = now();
    const end = Math.floor(time / HOUR) * HOUR;
    if (cached?.end === end && time < cached.until) return cached.task;
    const task = Promise.allSettled(SYMBOLS.map(async s => summarize(s, await source(s), end)))
      .then(results => {
        const series: Series[] = [];
        const unavailable: Symbol[] = [];
        results.forEach((r, i) => {
          if (r.status === "fulfilled") series.push(r.value);
          else unavailable.push(SYMBOLS[i]);
        });
        if (!series.length) throw new Error("Sem séries válidas.");
        return { end, series, unavailable };
      });
    cached = { end, until: time + 60000, task };
    return task;
  };
}
