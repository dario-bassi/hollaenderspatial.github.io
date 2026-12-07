// Lobe explorer: channels left of the bar, cell types right of it. Data: data/meta.json, data/layers/<family>.png
// (object id per pixel, 24-bit RGB; id = table row + 1), data/tables/<family>.json, data/channels/*.webp.
"use strict";
(async function () {
  const meta = await (await fetch("data/meta.json")).json();
  const W = meta.width, H = meta.height;
  const $ = (s) => document.querySelector(s);
  const vp = $("#vp"), stL = $("#stageL"), stR = $("#stageR"), layerR = $("#layerR"), bar = $("#bar");
  const status = (t) => { $("#status").textContent = t; $("#status").style.display = t ? "" : "none"; };
  for (const st of [stL, stR]) { st.style.width = W + "px"; st.style.height = H + "px"; }

  // ---------- view: pan / zoom / bar ----------
  let scale = 1, tx = 0, ty = 0, barX = 0.5;
  function apply() {
    const t = `translate(${tx}px,${ty}px) scale(${scale})`;
    stL.style.transform = t; stR.style.transform = t;
    const x = barX * vp.clientWidth;
    bar.style.left = (x - 1) + "px";
    layerR.style.clipPath = `inset(0 0 0 ${x}px)`;
    // scale bar: a round length close to 120 screen px
    const umPerScreenPx = meta.um_per_px / scale;
    const nice = [10, 20, 50, 100, 200, 500, 1000, 2000].find((v) => v / umPerScreenPx >= 80) || 2000;
    $("#scale").innerHTML = `<div style="width:${nice / umPerScreenPx}px"></div>${nice >= 1000 ? nice / 1000 + " mm" : nice + " µm"}`;
    $("#cls").classList.toggle("px", scale > 2);
  }
  function fit() {
    scale = Math.min(vp.clientWidth / W, vp.clientHeight / H) * 0.98;
    tx = (vp.clientWidth - W * scale) / 2; ty = (vp.clientHeight - H * scale) / 2; apply();
  }
  window.addEventListener("resize", apply);
  let drag = null;
  vp.addEventListener("pointerdown", (e) => {
    vp.setPointerCapture(e.pointerId);
    drag = { x: e.clientX, y: e.clientY, tx, ty, onBar: e.target === bar, moved: false };
    if (!drag.onBar) vp.classList.add("panning");
  });
  vp.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
    if (drag.onBar) { const r = vp.getBoundingClientRect(); barX = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)); }
    else { tx = drag.tx + dx; ty = drag.ty + dy; }
    apply();
  });
  vp.addEventListener("pointerup", (e) => {
    vp.classList.remove("panning");
    if (drag && !drag.moved && !drag.onBar) pick(e);
    drag = null;
  });
  vp.addEventListener("wheel", (e) => {
    e.preventDefault();
    const r = vp.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top;
    const k = Math.exp(-e.deltaY * 0.0015), ns = Math.min(8, Math.max(0.05, scale * k));
    tx = mx - (mx - tx) * ns / scale; ty = my - (my - ty) * ns / scale; scale = ns; apply();
  }, { passive: false });
  $("#fit").onclick = fit;

  // ---------- cell families ----------
  const fams = {};            // name -> {table, cat (Uint8: cat+1 per pixel), bitmap, vis (bool per cat)}
  async function decode(url) {
    const blob = await (await fetch(url)).blob();
    return createImageBitmap(blob, { colorSpaceConversion: "none", premultiplyAlpha: "none" });
  }
  const work = document.createElement("canvas"); work.width = W; work.height = H;
  const wctx = work.getContext("2d", { willReadFrequently: true });
  for (const name of meta.families) {
    status(`loading ${name} …`);
    const [table, bmp] = await Promise.all([(await fetch(`data/tables/${name}.json`)).json(), decode(`data/layers/${name}.png`)]);
    wctx.clearRect(0, 0, W, H); wctx.drawImage(bmp, 0, 0);
    const px = wctx.getImageData(0, 0, W, H).data;
    const rowCat = new Uint8Array(table.rows.length + 1);
    table.rows.forEach((r, i) => { rowCat[i + 1] = r[0] + 1; });
    const cat = new Uint8Array(W * H);
    for (let p = 0, q = 0; p < cat.length; p++, q += 4) {
      const id = (px[q] << 16) | (px[q + 1] << 8) | px[q + 2];
      if (id) cat[p] = rowCat[id] || 0;
    }
    const counts = new Array(table.cats.length).fill(0);
    table.rows.forEach((r) => counts[r[0]]++);
    fams[name] = { table, cat, bitmap: bmp, vis: table.cats.map(() => true), counts,
                   col: table.colours.map(hex32) };
  }
  function hex32(h) {   // "#rrggbb" -> little-endian RGBA uint32, opaque
    const v = parseInt(h.slice(1), 16);
    return (255 << 24) | ((v & 255) << 16) | (((v >> 8) & 255) << 8) | ((v >> 16) & 255);
  }
  const cls = $("#cls"); cls.width = W; cls.height = H;
  const cctx = cls.getContext("2d");
  const out = cctx.createImageData(W, H), out32 = new Uint32Array(out.data.buffer);
  const order = meta.families.slice().reverse();       // top first
  function composite() {
    const fs = order.map((n) => fams[n]);
    const vis = fs.map((f) => f.vis.map((v, i) => (v ? f.col[i] : 0)));
    const n = W * H;
    for (let p = 0; p < n; p++) {
      let v = 0;
      for (let k = 0; k < fs.length; k++) {
        const c = fs[k].cat[p];
        if (c) { const col = vis[k][c - 1]; if (col) { v = col; break; } }
      }
      out32[p] = v;
    }
    cctx.putImageData(out, 0, 0);
  }

  // ---------- tree of tick boxes ----------
  const leavesOf = (node) => (node.children ? node.children.flatMap(leavesOf) : [node]);
  function countOf(node) { return leavesOf(node).reduce((s, l) => s + fams[l.family].counts[l.cat], 0); }
  const boxes = [];
  function build(node, parentEl) {
    const n = countOf(node);
    if (!node.children) {
      const l = document.createElement("label");
      const cb = document.createElement("input"); cb.type = "checkbox"; cb.checked = true;
      cb.onchange = () => { fams[node.family].vis[node.cat] = cb.checked; sync(); composite(); };
      node._cb = cb; boxes.push(node);
      l.append(cb, Object.assign(document.createElement("i"), { className: "sw", style: `background:${fams[node.family].table.colours[node.cat]}` }),
               document.createTextNode(node.name), Object.assign(document.createElement("span"), { className: "n", textContent: n.toLocaleString() }));
      parentEl.append(l); return;
    }
    const d = document.createElement("details"); d.open = node.open !== false;
    const s = document.createElement("summary"); const l = document.createElement("label"); l.style.display = "inline-flex";
    const cb = document.createElement("input"); cb.type = "checkbox"; cb.checked = true;
    cb.onclick = (e) => e.stopPropagation();
    cb.onchange = () => { leavesOf(node).forEach((lf) => { lf._cb.checked = cb.checked; fams[lf.family].vis[lf.cat] = cb.checked; }); sync(); composite(); };
    node._cb = cb;
    l.append(cb, document.createTextNode(node.name), Object.assign(document.createElement("span"), { className: "n", textContent: " " + n.toLocaleString() }));
    s.append(l); d.append(s);
    const kids = document.createElement("div"); kids.className = "kids"; d.append(kids);
    node.children.forEach((c) => build(c, kids));
    parentEl.append(d);
  }
  function sync(nodes = meta.tree) {   // parent boxes: checked / indeterminate from their leaves
    for (const n of nodes) {
      if (!n.children) continue;
      sync(n.children);
      const ls = leavesOf(n), on = ls.filter((l) => l._cb.checked).length;
      n._cb.checked = on === ls.length; n._cb.indeterminate = on > 0 && on < ls.length;
    }
  }
  meta.tree.forEach((n, i) => { n.open = i === 0; build(n, $("#tree")); });
  $("#all").onclick = () => { boxes.forEach((l) => { l._cb.checked = true; fams[l.family].vis[l.cat] = true; }); sync(); composite(); };
  $("#none").onclick = () => { boxes.forEach((l) => { l._cb.checked = false; fams[l.family].vis[l.cat] = false; }); sync(); composite(); };
  $("#opacity").oninput = (e) => { cls.style.opacity = e.target.value / 100; };

  // ---------- channels ----------
  const mix = $("#mix"); mix.width = W; mix.height = H;
  const mctx = mix.getContext("2d");
  const tmp = document.createElement("canvas"); tmp.width = W; tmp.height = H;
  const tctx = tmp.getContext("2d");
  const chans = meta.channels.map((c) => ({ ...c, on: c.name in meta.default_channels,
                                            colour: meta.default_channels[c.name] || "#ffffff", img: null }));
  const loadImg = (c) => c.img || (c.img = new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = c.file; }));
  async function remix() {
    const act = chans.filter((c) => c.on);
    status(act.length ? "loading channels …" : "");
    const imgs = await Promise.all(act.map(loadImg));
    mctx.globalCompositeOperation = "source-over"; mctx.fillStyle = "#000"; mctx.fillRect(0, 0, W, H);
    act.forEach((c, i) => {
      tctx.globalCompositeOperation = "source-over"; tctx.drawImage(imgs[i], 0, 0);
      tctx.globalCompositeOperation = "multiply"; tctx.fillStyle = c.colour; tctx.fillRect(0, 0, W, H);
      mctx.globalCompositeOperation = "lighter"; mctx.drawImage(tmp, 0, 0);
    });
    status("");
  }
  for (const c of chans) {
    const row = document.createElement("div"); row.className = "chrow";
    const cb = document.createElement("input"); cb.type = "checkbox"; cb.checked = c.on;
    const col = document.createElement("input"); col.type = "color"; col.value = c.colour;
    cb.onchange = () => { c.on = cb.checked; remix(); };
    col.oninput = () => { c.colour = col.value; if (c.on) remix(); };
    const l = document.createElement("label"); l.append(cb, document.createTextNode(c.name));
    row.append(col, l); $("#channels").append(row);
  }
  $("#gain").oninput = (e) => { mix.style.filter = `brightness(${e.target.value / 100})`; };

  // ---------- click: the object under the pointer (top family first, visible categories only) ----------
  const one = document.createElement("canvas"); one.width = one.height = 1;
  const octx = one.getContext("2d", { willReadFrequently: true });
  const FAM_NAME = { mtec: "mTEC", ctec: "cTEC", tcells: "T cell", nont: "non-T cell", stroma: "stroma area" };
  function pick(e) {
    const r = vp.getBoundingClientRect();
    const x = Math.floor((e.clientX - r.left - tx) / scale), y = Math.floor((e.clientY - r.top - ty) / scale);
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    for (const name of order) {
      const f = fams[name], c = f.cat[y * W + x];
      if (!c || !f.vis[c - 1]) continue;
      octx.clearRect(0, 0, 1, 1); octx.drawImage(f.bitmap, x, y, 1, 1, 0, 0, 1, 1);
      const d = octx.getImageData(0, 0, 1, 1).data, id = (d[0] << 16) | (d[1] << 8) | d[2];
      const row = f.table.rows[id - 1];
      if (!row) continue;
      const cells = f.table.fields.map((fn, i) => `<tr><td>${fn}</td><td>${row[i + 1] ?? "–"}</td></tr>`).join("");
      $("#info").innerHTML = `<p><i class="sw" style="display:inline-block;background:${f.table.colours[row[0]]}"></i> <b>${FAM_NAME[name]}</b>: ${f.table.cats[row[0]]}</p>
        <table>${cells}<tr><td>position (px)</td><td>x ${x}, y ${y}</td></tr></table>`;
      return;
    }
    $("#info").innerHTML = `<p class="note">Nothing shown at x ${x}, y ${y}.</p>`;
  }

  $("#runs").innerHTML = Object.entries(meta.runs).map(([k, v]) => `<div>${k}: <code>${v}</code></div>`).join("");
  composite(); fit(); await remix();
})().catch((err) => { document.querySelector("#status").textContent = "error: " + err.message; console.error(err); });
