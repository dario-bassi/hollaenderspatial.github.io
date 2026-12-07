// UMAP page: per section (mTEC, cTEC) the UMAP next to the lobe. data/umap_<family>.json: points [x, y, cell id,
// state index], states, groupings (groups: label, colour, member per point);
// data/tables/<family>.json + data/layers/<family>.png give where each cell lies.
"use strict";
const GREY = "#d4d4d4";

async function section(root, family) {
  const meta = await (await fetch("data/meta.json")).json();
  const [u, table] = await Promise.all([(await fetch(`data/umap_${family}.json`)).json(),
                                        (await fetch(`data/tables/${family}.json`)).json()]);
  const W = meta.width, H = meta.height, F = Math.ceil(W / 900);      // lobe map at 1/F
  const w = Math.ceil(W / F), h = Math.ceil(H / F);
  // layer id -> point index (the table's 2nd value is the cell id)
  const pointOfCell = new Map(u.points.map((p, i) => [p[2], i]));
  const pointOfLayer = new Int32Array(table.rows.length + 1).fill(-1);
  table.rows.forEach((r, i) => { const k = pointOfCell.get(r[1]); if (k !== undefined) pointOfLayer[i + 1] = k; });
  // the lobe map: point index per small pixel, and each point's centre
  const bmp = await createImageBitmap(await (await fetch(`data/layers/${family}.png`)).blob(),
                                      { colorSpaceConversion: "none", premultiplyAlpha: "none" });
  const c0 = document.createElement("canvas"); c0.width = W; c0.height = H;
  const x0 = c0.getContext("2d", { willReadFrequently: true }); x0.drawImage(bmp, 0, 0);
  const px = x0.getImageData(0, 0, W, H).data;
  const small = new Int32Array(w * h).fill(-1);
  const sx = new Float64Array(u.points.length), sy = new Float64Array(u.points.length), sn = new Float64Array(u.points.length);
  for (let y = 0; y < H; y += F) for (let x = 0; x < W; x += F) {
    const q = (y * W + x) * 4, id = (px[q] << 16) | (px[q + 1] << 8) | px[q + 2];
    if (!id) continue;
    const k = pointOfLayer[id]; if (k < 0) continue;
    small[(y / F) * w + x / F] = k; sx[k] += x / F; sy[k] += y / F; sn[k]++;
  }
  c0.width = c0.height = 1;
  const region = await new Promise((res) => { const im = new Image(); im.onload = () => res(im); im.src = "data/layers/region.png"; });

  // ---------- DOM ----------
  const modes = [{ title: "colour by state" }, ...u.groupings.map((g, i) => ({ title: g.title, g: i }))];
  root.querySelector(".ctrl").innerHTML = modes.map((m, i) =>
    `<label><input type="radio" name="${family}-mode" value="${i}" ${i === 0 ? "checked" : ""}> ${m.title}</label>`).join("");
  const ucv = root.querySelector(".umap"), mcv = root.querySelector(".map"), tip = root.querySelector(".tip");
  const legend = root.querySelector(".legend");
  const UW = 900, UH = 760; ucv.width = UW; ucv.height = UH; mcv.width = w; mcv.height = h;
  const uctx = ucv.getContext("2d"), mctx = mcv.getContext("2d");
  const M = 30, sxU = (x) => M + (x - u.xlim[0]) / (u.xlim[1] - u.xlim[0]) * (UW - 2 * M);
  const syU = (y) => UH - M - (y - u.ylim[0]) / (u.ylim[1] - u.ylim[0]) * (UH - 2 * M);
  let mode = 0, hover = -1;
  const order = u.points.map((_, i) => i).sort(() => 0.5 - Math.random());       // no state always on top

  function colourOf(i) {
    if (mode === 0) return u.states[u.points[i][3]].colour;
    const g = u.groupings[modes[mode].g].groups;
    return g[0].member[i] ? g[0].colour : g[1].member[i] ? g[1].colour : GREY;
  }
  function drawUmap() {
    uctx.fillStyle = "#fff"; uctx.fillRect(0, 0, UW, UH);
    for (const i of order) {
      const p = u.points[i], c = colourOf(i);
      uctx.fillStyle = c; uctx.beginPath(); uctx.arc(sxU(p[0]), syU(p[1]), c === GREY ? 2.6 : 3.4, 0, 7); uctx.fill();
    }
    uctx.fillStyle = "#666"; uctx.font = "14px sans-serif"; uctx.fillText("UMAP 1 →", UW - 100, UH - 8);
    uctx.save(); uctx.translate(14, 100); uctx.rotate(-Math.PI / 2); uctx.fillText("UMAP 2 →", 0, 0); uctx.restore();
    if (hover >= 0) {
      const p = u.points[hover];
      uctx.strokeStyle = "#191919"; uctx.lineWidth = 2.5; uctx.beginPath(); uctx.arc(sxU(p[0]), syU(p[1]), 9, 0, 7); uctx.stroke();
    }
  }
  const img = mctx.createImageData(w, h), d32 = new Uint32Array(img.data.buffer);
  const hex32 = (hx) => { const v = parseInt(hx.slice(1), 16); return (255 << 24) | ((v & 255) << 16) | (((v >> 8) & 255) << 8) | ((v >> 16) & 255); };
  function drawMap() {
    const cols = u.points.map((_, i) => hex32(colourOf(i)));
    for (let p = 0; p < small.length; p++) d32[p] = small[p] >= 0 ? cols[small[p]] : 0;
    mctx.fillStyle = "#fff"; mctx.fillRect(0, 0, w, h);
    mctx.globalAlpha = 0.35; mctx.drawImage(region, 0, 0, w, h); mctx.globalAlpha = 1;
    const t = document.createElement("canvas"); t.width = w; t.height = h; t.getContext("2d").putImageData(img, 0, 0);
    mctx.drawImage(t, 0, 0);
    if (hover >= 0 && sn[hover]) {
      const cx = sx[hover] / sn[hover], cy = sy[hover] / sn[hover];
      mctx.strokeStyle = "#191919"; mctx.lineWidth = 2.5; mctx.beginPath(); mctx.arc(cx, cy, 10, 0, 7); mctx.stroke();
      mctx.strokeStyle = "#fff"; mctx.lineWidth = 1; mctx.beginPath(); mctx.arc(cx, cy, 12, 0, 7); mctx.stroke();
    }
  }
  function drawLegend() {
    const items = mode === 0
      ? u.states.map((s) => [s.colour, s.name])
      : [...u.groupings[modes[mode].g].groups.map((g) => [g.colour, g.label]),
         ...(u.groupings[modes[mode].g].groups.every((g) => g.n) && u.points.some((_, i) => !u.groupings[modes[mode].g].groups.some((g) => g.member[i])) ? [[GREY, "other cells"]] : [])];
    legend.innerHTML = items.map(([c, t]) => `<span>${c ? `<i style="background:${c}"></i>` : ""}${t}</span>`).join("");
  }
  const redraw = () => { drawUmap(); drawMap(); };
  function setHover(i, ev, canvas) {
    if (i !== hover) { hover = i; redraw(); }
    if (i < 0) { tip.style.display = "none"; return; }
    const p = u.points[i], r = canvas.getBoundingClientRect(), pr = root.querySelector(".upair").getBoundingClientRect();
    tip.textContent = `cell ${p[2]} · ${u.states[p[3]].name}`;
    tip.style.display = "block"; tip.style.left = (ev.clientX - pr.left + 12) + "px"; tip.style.top = (ev.clientY - pr.top + 12) + "px";
  }
  ucv.addEventListener("mousemove", (e) => {
    const r = ucv.getBoundingClientRect(), x = (e.clientX - r.left) * UW / r.width, y = (e.clientY - r.top) * UH / r.height;
    let best = -1, bd = 64;
    u.points.forEach((p, i) => { const dx = sxU(p[0]) - x, dy = syU(p[1]) - y, dd = dx * dx + dy * dy; if (dd < bd) { bd = dd; best = i; } });
    setHover(best, e, ucv);
  });
  mcv.addEventListener("mousemove", (e) => {
    const r = mcv.getBoundingClientRect();
    const x = Math.floor((e.clientX - r.left) * w / r.width), y = Math.floor((e.clientY - r.top) * h / r.height);
    setHover(x >= 0 && y >= 0 && x < w && y < h ? small[y * w + x] : -1, e, mcv);
  });
  for (const cv of [ucv, mcv]) cv.addEventListener("mouseleave", () => setHover(-1));
  root.querySelector(".ctrl").addEventListener("change", (e) => { mode = +e.target.value; drawLegend(); redraw(); });
  drawLegend(); redraw();
  root.querySelector(".loading").remove();
}

section(document.querySelector("#mtec"), "mtec").catch((e) => { console.error(e); document.querySelector("#mtec .loading").textContent = "error: " + e.message; });
section(document.querySelector("#ctec"), "ctec").catch((e) => { console.error(e); document.querySelector("#ctec .loading").textContent = "error: " + e.message; });
