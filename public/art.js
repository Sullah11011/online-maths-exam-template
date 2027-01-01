// Draws the question pictures as SVG from short descriptions sent by the server.
"use strict";
window.drawArt = function drawArt(a) {
  const NS = "http://www.w3.org/2000/svg";
  const el = (tag, attrs, parent, text) => {
    const n = document.createElementNS(NS, tag);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    if (text !== undefined) n.textContent = text;
    if (parent) parent.append(n);
    return n;
  };
  const INK = "#1b2a52", ORANGE = "#f58220", PALE = "#ffffff", BLUE = "#3d7be0", GREEN = "#1e8a5f", YELLOW = "#ffc531", RED = "#d93a3f";
  const box = (w, h) => el("svg", { viewBox: `0 0 ${w} ${h}`, role: "img", "aria-label": a.alt || "Picture", class: "art art-" + a.type });
  const pt = (cx, cy, r, deg) => [cx + r * Math.cos((deg - 90) * Math.PI / 180), cy + r * Math.sin((deg - 90) * Math.PI / 180)];
  const poly = (cx, cy, r, n, turn = 0) => Array.from({ length: n }, (_, i) => pt(cx, cy, r, turn + i * 360 / n).map((v) => v.toFixed(1)).join(",")).join(" ");
  const star = (cx, cy, r) => Array.from({ length: 10 }, (_, i) => pt(cx, cy, i % 2 ? r * 0.45 : r, i * 36).map((v) => v.toFixed(1)).join(",")).join(" ");
  const line = { stroke: INK, "stroke-width": 3, "stroke-linejoin": "round", "stroke-linecap": "round" };
  const label = (s, x, y, t, size = 20, fill = INK) => el("text", { x, y, "font-size": size, "text-anchor": "middle", "font-weight": 700, fill }, s, t);
  let s;

  switch (a.type) {
    case "stars":
      s = box(a.cols * 52 + 16, a.rows * 50 + 12);
      for (let r = 0; r < a.rows; r++) for (let c = 0; c < a.cols; c++) el("polygon", { points: star(34 + c * 52, 32 + r * 50, 20), fill: YELLOW, ...line, "stroke-width": 2 }, s);
      break;
    case "pie":
      s = box(220, 220);
      for (let i = 0; i < a.parts; i++) {
        const [x1, y1] = pt(110, 110, 98, i * 360 / a.parts), [x2, y2] = pt(110, 110, 98, (i + 1) * 360 / a.parts);
        el("path", { d: `M110 110L${x1} ${y1}A98 98 0 0 1 ${x2} ${y2}Z`, fill: i < a.on ? ORANGE : PALE, ...line }, s);
      }
      break;
    case "bar":
      s = box(a.parts * 76 + 10, 90);
      for (let i = 0; i < a.parts; i++) el("rect", { x: 5 + i * 76, y: 5, width: 76, height: 80, fill: i < a.on ? ORANGE : PALE, ...line }, s);
      break;
    case "polygon":
      s = box(220, 210);
      el("polygon", { points: poly(110, 105, 95, a.sides, 90), fill: "#bfe5d4", ...line, stroke: GREEN, "stroke-width": 5 }, s);
      break;
    case "rect":
      s = box(330, 220);
      el("rect", { x: 20, y: 12, width: a.w * 38, height: a.h * 38, fill: "#d9e7ff", ...line, stroke: BLUE, "stroke-width": 5 }, s);
      label(s, 20 + a.w * 19, a.h * 38 + 42, a.w + " cm", 24);
      label(s, a.w * 38 + 56, 12 + a.h * 19 + 8, a.h + " cm", 24);
      break;
    case "clock": {
      s = box(240, 240);
      el("circle", { cx: 120, cy: 120, r: 112, fill: PALE, ...line, stroke: BLUE, "stroke-width": 8 }, s);
      for (let i = 0; i < 60; i++) { const [x1, y1] = pt(120, 120, 105, i * 6), [x2, y2] = pt(120, 120, i % 5 ? 101 : 96, i * 6); el("line", { x1, y1, x2, y2, ...line, "stroke-width": i % 5 ? 1.5 : 3 }, s); }
      for (let i = 1; i <= 12; i++) { const [x, y] = pt(120, 120, 82, i * 30); label(s, x, y + 7, String(i), 20); }
      const [hx, hy] = pt(120, 120, 46, (a.h % 12) * 30 + a.m / 2), [mx, my] = pt(120, 120, 68, a.m * 6);
      el("line", { x1: 120, y1: 120, x2: mx, y2: my, ...line, "stroke-width": 5, stroke: BLUE }, s);
      el("line", { x1: 120, y1: 120, x2: hx, y2: hy, ...line, "stroke-width": 9 }, s);
      el("circle", { cx: 120, cy: 120, r: 7, fill: RED }, s);
      break;
    }
    case "ruler": {
      const u = 40, x0 = 24, x = (n) => x0 + n * u;
      s = box(x0 * 2 + 10 * u, 142);
      const p = x(a.from), q = x(a.to);
      for (const n of [a.from, a.to]) el("line", { x1: x(n), y1: 10, x2: x(n), y2: 76, stroke: RED, "stroke-width": 2, "stroke-dasharray": "5 5" }, s);
      el("rect", { x: p, y: 24, width: 16, height: 26, fill: "#f08a93", ...line, "stroke-width": 2 }, s);
      el("rect", { x: p + 16, y: 24, width: q - p - 46, height: 26, fill: YELLOW, ...line, "stroke-width": 2 }, s);
      el("polygon", { points: `${q - 30},24 ${q},37 ${q - 30},50`, fill: "#f3d6ae", ...line, "stroke-width": 2 }, s);
      el("polygon", { points: `${q - 10},32.7 ${q},37 ${q - 10},41.3`, fill: INK }, s);
      el("rect", { x: 4, y: 76, width: x0 * 2 + 10 * u - 8, height: 60, rx: 4, fill: "#e4f3ec", ...line, stroke: GREEN }, s);
      for (let i = 0; i <= 20; i++) el("line", { x1: x(i / 2), y1: 78, x2: x(i / 2), y2: i % 2 ? 88 : 98, ...line, "stroke-width": 2 }, s);
      for (let i = 0; i <= 10; i++) label(s, x(i), 120, String(i), 19);
      break;
    }
    case "money": {
      const fills = { 50: "#e6d5f5", 20: "#ffe0c2", 10: "#d3eedf", 5: "#f2e3a8" };
      s = box(a.items.length * 128 - 20, 84);
      a.items.forEach((v, i) => {
        const x = 2 + i * 128;
        if (v >= 10) { el("rect", { x, y: 8, width: 116, height: 66, rx: 6, fill: fills[v] || PALE, ...line }, s); label(s, x + 58, 50, "Rs " + v, 26); }
        else { el("circle", { cx: x + 42, cy: 41, r: 34, fill: fills[v] || PALE, ...line }, s); label(s, x + 42, 49, "Rs " + v, 20); }
      });
      break;
    }
    case "pattern":
      s = box((a.items.length + 1) * 78 + 6, 84);
      a.items.forEach((t, i) => {
        const cx = 42 + i * 78, c = { ...line };
        if (t === "circle") el("circle", { cx, cy: 42, r: 27, fill: "#9cc2ff", ...c }, s);
        if (t === "square") el("rect", { x: cx - 26, y: 16, width: 52, height: 52, fill: YELLOW, ...c }, s);
        if (t === "triangle") el("polygon", { points: `${cx},12 ${cx + 30},68 ${cx - 30},68`, fill: "#8fd3b4", ...c }, s);
      });
      el("rect", { x: 42 + a.items.length * 78 - 28, y: 14, width: 56, height: 56, rx: 6, fill: PALE, ...line, "stroke-dasharray": "7 8" }, s);
      label(s, 42 + a.items.length * 78, 53, "?", 30);
      break;
    default: return null;
  }
  const [, , w] = s.getAttribute("viewBox").split(" ");
  s.setAttribute("width", w);
  return s;
};
