const number = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
function item(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

function card(s, slider) {
  const article = document.createElement("article");
  const heading = document.createElement("div");
  heading.className = "row";
  const change = item("span", (s.change > 0 ? "+" : "") + number.format(s.change) + "% · 24 h");
  change.className = s.change < 0 ? "loss" : "gain";
  heading.append(item("strong", s.symbol.replace("USDT", " / USDT")), change);
  const price = item("p", number.format(s.close));
  price.className = "last-price";
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");

  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "24 fechamentos horários de " + s.symbol + " em USDT");
  const line = document.createElementNS(ns, "polyline");
  const min = Math.min(...s.closes);
  const range = Math.max(...s.closes) - min;
  line.setAttribute("points", s.closes.map((p, i) =>
    (2 + 236 * i / 23) + "," + (range ? 52 - 48 * (p - min) / range : 28)).join(" "));
  svg.setAttribute("class", change.className);
  const marker = document.createElementNS(ns, "circle");
  marker.setAttribute("r", "4");
  marker.setAttribute("fill", "currentColor");
  marker.setAttribute("stroke", "white");
  marker.setAttribute("stroke-width", "1.5");
  svg.setAttribute("viewBox", "-4 -3 248 62");
  svg.append(line, marker);
  const selected = item("p", "");
  selected.className = "at-hour";
  function highlight() {
    const index = Number(slider.value);
    const point = line.points.getItem(index);
    marker.setAttribute("cx", point.x);
    marker.setAttribute("cy", point.y);
    selected.textContent = "Na hora selecionada · " + number.format(s.closes[index]);
  }
  slider.addEventListener("input", highlight);
  highlight();
  article.append(heading, price, svg, selected,
    item("p", "Mín. " + number.format(s.low) + "  ·  Máx. " + number.format(s.high)));
  return article;
}

export function showSeries(container, data) {
  const control = document.createElement("div");
  control.className = "hour-control";
  const label = item("label", "Comparar por hora");
  label.htmlFor = "radarHour";
  const slider = document.createElement("input");
  slider.type = "range";
  slider.id = "radarHour";
  slider.min = "0";
  slider.max = "23";
  slider.value = "23";
  const stamp = item("output", "");
  stamp.setAttribute("for", "radarHour");
  const format = new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit",
  });
  function highlight() {
    const time = data.end - (23 - Number(slider.value)) * 3600000;
    stamp.textContent = format.format(new Date(time)) + " BRT";
    slider.setAttribute("aria-valuetext", stamp.textContent);
  }
  slider.addEventListener("input", highlight);
  highlight();
  control.append(label, slider, stamp);
  container.replaceChildren(control, ...data.series.map(s => card(s, slider)));
}
