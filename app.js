"use strict";

(function () {
  const DB_NAME = "jadro-terennizaznam", DB_VERSION = 1, STORE_NAME = "fotografie", SAVE_KEY = "jadro-session-v1";
  const NS = {
    w: "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
    r: "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
    wp: "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing",
    a: "http://schemas.openxmlformats.org/drawingml/2006/main",
    pic: "http://schemas.openxmlformats.org/drawingml/2006/picture",
    rel: "http://schemas.openxmlformats.org/package/2006/relationships",
    ct: "http://schemas.openxmlformats.org/package/2006/content-types"
  };
  const $ = function (id) { return document.getElementById(id); };
  const ui = {
    project: $("projectInput"), borehole: $("boreholeInput"), geologist: $("geologistInput"), date: $("dateInput"), nativeDate: $("nativeDateInput"), datePickerBtn: $("datePickerBtn"),
    projectSummary: $("projectSummary"), depthSummary: $("depthSummary"), laneCount: $("laneCount"),
    grid: $("gridOverlay"), cameraFrame: $("cameraFrame"), video: $("cameraVideo"),
    cameraEmpty: $("cameraEmpty"), cameraLabel: $("cameraLabel"), cameraBtn: $("cameraBtn"),
    cameraButtonText: $("cameraButtonText"), captureCanvas: $("captureCanvas"), currentLevelBadge: $("currentLevelBadge"), nextLevelBadge: $("nextLevelBadge"),
    overflowToggle: $("overflowToggle"), photoInput: $("photoInput"), shotList: $("shotList"),
    emptyState: $("emptyState"), shotCount: $("shotCount"), logSummary: $("logSummary"),
    summaryDepth: $("summaryDepth"), summaryEnd: $("summaryEnd"), exportBtn: $("exportBtn"),
    exportStatus: $("exportStatus"), editorModal: $("editorModal"), editorCanvas: $("editorCanvas"),
    editorLaneCount: $("editorLaneCount"), editorOverflow: $("editorOverflow"), toast: $("toast")
  };
  function localDateValue(date) {
    const d = date || new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }
  function parseCzechDate(value) {
    const match = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(String(value || "").trim());
    if (!match) return "";
    const day = Number(match[1]), month = Number(match[2]), year = Number(match[3]);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return "";
    return String(year).padStart(4, "0") + "-" + String(month).padStart(2, "0") + "-" + String(day).padStart(2, "0");
  }
  function newId() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return "p-" + Date.now() + "-" + Math.random().toString(36).slice(2, 9);
  }
  const state = {
    metadata: { project: "", borehole: "", geologist: "", date: localDateValue() },
    laneCount: 3,
    shots: []
  };
  let dbPromise = null, shotUrls = new Map(), cameraStream = null, editor = null, toastTimer = null, gridVisible = true;

  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve, reject) {
      if (!window.indexedDB) { reject(new Error("Toto zařízení nepodporuje místní úložiště fotografií.")); return; }
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = function () {
        const database = request.result;
        if (!database.objectStoreNames.contains(STORE_NAME)) database.createObjectStore(STORE_NAME, { keyPath: "id" });
      };
      request.onsuccess = function () { resolve(request.result); };
      request.onerror = function () { reject(request.error || new Error("Úložiště se nepodařilo otevřít.")); };
    });
    return dbPromise;
  }
  async function dbPut(record) {
    const database = await openDb();
    return new Promise(function (resolve, reject) {
      const tx = database.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = function () { resolve(); };
      tx.onerror = function () { reject(tx.error || new Error("Fotografii se nepodařilo uložit.")); };
    });
  }
  async function dbGet(id) {
    const database = await openDb();
    return new Promise(function (resolve, reject) {
      const request = database.transaction(STORE_NAME, "readonly").objectStore(STORE_NAME).get(id);
      request.onsuccess = function () { resolve(request.result || null); };
      request.onerror = function () { reject(request.error); };
    });
  }
  async function dbDelete(id) {
    const database = await openDb();
    return new Promise(function (resolve, reject) {
      const tx = database.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = function () { resolve(); };
      tx.onerror = function () { reject(tx.error); };
    });
  }
  async function dbClear() {
    const database = await openDb();
    return new Promise(function (resolve, reject) {
      const tx = database.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = function () { resolve(); };
      tx.onerror = function () { reject(tx.error); };
    });
  }
  function persist() {
    const record = {
      metadata: state.metadata, laneCount: state.laneCount,
      shots: state.shots.map(function (shot) {
        return { id: shot.id, lanes: shot.lanes, overflow: !!shot.overflow, capturedAt: shot.capturedAt };
      })
    };
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(record)); }
    catch (error) { showToast("Záznam se nepodařilo uložit do prohlížeče."); }
  }
  async function restore() {
    try {
      const saved = JSON.parse(localStorage.getItem(SAVE_KEY) || "null");
      if (!saved || !saved.metadata) return;
      state.metadata = Object.assign(state.metadata, saved.metadata);
      state.laneCount = Math.min(6, Math.max(1, Number(saved.laneCount) || 3));
      const oldShots = Array.isArray(saved.shots) ? saved.shots : [];
      for (const shot of oldShots) {
        try {
          const stored = await dbGet(shot.id);
          if (stored && stored.blob) state.shots.push({
            id: shot.id, lanes: Math.min(6, Math.max(1, Number(shot.lanes) || 1)),
            overflow: !!shot.overflow, capturedAt: shot.capturedAt || "", blob: stored.blob
          });
        } catch (error) { /* A missing local photo does not prevent restoring the record. */ }
      }
    } catch (error) { showToast("Uložený záznam se nepodařilo načíst."); }
  }
  function showToast(message) {
    ui.toast.textContent = message;
    ui.toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { ui.toast.classList.remove("show"); }, 3300);
  }
  function formatMeter(value) { return Number(value).toFixed(1).replace(".", ","); }
  function totalMeters() { return state.shots.reduce(function (sum, shot) { return sum + Number(shot.lanes || 0); }, 0); }
  function startMeter(index) { return state.shots.slice(0, index).reduce(function (sum, shot) { return sum + Number(shot.lanes || 0); }, 0); }
  function formatDate(iso) {
    if (!iso) return "";
    const parts = iso.split("-");
    return parts.length === 3 ? parts[2] + "." + parts[1] + "." + parts[0] : iso;
  }
  function refreshMetadataSummary() {
    ui.projectSummary.textContent = ui.project.value.trim() || "Nová zakázka";
    ui.depthSummary.textContent = formatMeter(totalMeters()) + " m";
    ui.currentLevelBadge.textContent = formatMeter(totalMeters());
    ui.nextLevelBadge.textContent = formatMeter(totalMeters() + Number(ui.laneCount.value || state.laneCount));
    updateExportState();
  }
  function updateGrid() {
    const lanes = Number(ui.laneCount.value || 3);
    ui.grid.replaceChildren();
    const center = document.createElement("div");
    center.className = "grid-vline";
    ui.grid.appendChild(center);
    for (let i = 0; i <= lanes; i++) {
      const row = document.createElement("div");
      row.className = "grid-row";
      row.style.top = (i / lanes * 100) + "%";
      const value = formatMeter(totalMeters() + i);
      const left = document.createElement("span");
      left.className = "grid-row-label"; left.textContent = value;
      const right = document.createElement("span");
      right.className = "grid-row-label right"; right.textContent = value;
      row.append(left, right); ui.grid.appendChild(row);
    }
    for (let i = 0; i < lanes; i++) {
      const label = document.createElement("span");
      label.className = "grid-lane-label";
      label.style.top = ((i + 0.5) / lanes * 100) + "%";
      label.textContent = formatMeter(totalMeters() + i) + "–" + formatMeter(totalMeters() + i + 1) + " m";
      ui.grid.appendChild(label);
    }
    ui.grid.classList.toggle("grid-hidden", !gridVisible);
    refreshMetadataSummary();
  }
  function createShotUrl(shot) {
    if (!shotUrls.has(shot.id) && shot.blob) shotUrls.set(shot.id, URL.createObjectURL(shot.blob));
    return shotUrls.get(shot.id) || "";
  }
  function makeSvgIcon(name) {
    const paths = {
      edit: '<path d="M4 16.5V20h3.5L19 8.5 15.5 5 4 16.5Z"/><path d="m13.5 7 3.5 3.5"/>',
      up: '<path d="m6 14 6-6 6 6"/>',
      down: '<path d="m6 10 6 6 6-6"/>',
      delete: '<path d="M4 7h16M9 7V4h6v3m-9 0 1 13h10l1-13M10 11v5M14 11v5"/>'
    };
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24"); svg.setAttribute("aria-hidden", "true"); svg.innerHTML = paths[name] || "";
    return svg;
  }
  function actionButton(label, icon, action, extraClass) {
    const button = document.createElement("button");
    button.type = "button"; button.className = "shot-action" + (extraClass ? " " + extraClass : "");
    button.setAttribute("aria-label", label); button.title = label; button.appendChild(makeSvgIcon(icon));
    button.addEventListener("click", action);
    return button;
  }
  function renderShots() {
    ui.shotList.replaceChildren();
    ui.shotCount.textContent = String(state.shots.length);
    ui.emptyState.hidden = state.shots.length > 0;
    ui.logSummary.hidden = state.shots.length === 0;
    if (!state.shots.length) { ui.shotList.appendChild(ui.emptyState); return; }
    state.shots.forEach(function (shot, index) {
      const start = startMeter(index), end = start + Number(shot.lanes);
      const item = document.createElement("article"); item.className = "shot-item"; item.setAttribute("data-id", shot.id);
      const thumb = document.createElement("div"); thumb.className = "shot-thumb";
      const img = document.createElement("img"); img.src = createShotUrl(shot); img.alt = "Náhled fotografie záběru " + (index + 1);
      thumb.appendChild(img);
      const seq = document.createElement("span"); seq.className = "shot-seq"; seq.textContent = String(index + 1).padStart(2, "0"); thumb.appendChild(seq);
      if (shot.overflow) { const overflow = document.createElement("span"); overflow.className = "overflow-tag"; overflow.textContent = "PŘESAH"; thumb.appendChild(overflow); }
      const main = document.createElement("div"); main.className = "shot-main";
      const title = document.createElement("div"); title.className = "shot-title"; title.textContent = "Záběr " + String(index + 1).padStart(2, "0");
      const editMark = document.createElement("span"); editMark.className = "edit-mark"; editMark.textContent = "· upravit"; title.appendChild(editMark);
      const range = document.createElement("div"); range.className = "shot-range"; range.textContent = formatMeter(start) + "–" + formatMeter(end) + " m";
      const meta = document.createElement("div"); meta.className = "shot-meta";
      meta.textContent = shot.lanes + (shot.lanes === 1 ? " žlab" : shot.lanes < 5 ? " žlaby" : " žlabů") + (shot.overflow ? " · jádro přesahuje" : "");
      main.append(title, range, meta);
      const actions = document.createElement("div"); actions.className = "shot-actions";
      actions.append(
        actionButton("Upravit ořez a otočení", "edit", function () { editShot(shot.id); }),
        actionButton("Posunout výše", "up", function () { moveShot(shot.id, -1); }),
        actionButton("Posunout níže", "down", function () { moveShot(shot.id, 1); }),
        actionButton("Odebrat fotografii", "delete", function () { removeShot(shot.id); }, "delete")
      );
      item.append(thumb, main, actions); ui.shotList.appendChild(item);
    });
    const meters = totalMeters();
    ui.summaryDepth.textContent = meters + (meters === 1 ? " žlab" : meters < 5 ? " žlaby" : " žlabů") + " zachyceno";
    ui.summaryEnd.textContent = formatMeter(meters) + " m";
  }
  function updateExportState() {
    if (!ui.exportBtn) return;
    const missing = [];
    if (!ui.project.value.trim()) missing.push("název zakázky");
    if (!ui.borehole.value.trim()) missing.push("číslo vrtu");
    if (!ui.geologist.value.trim()) missing.push("jméno geologa");
    if (!parseCzechDate(ui.date.value)) missing.push("datum ve formátu dd.mm.rrrr");
    const ready = state.shots.length > 0 && missing.length === 0;
    ui.exportBtn.disabled = !ready;
    if (!state.shots.length) ui.exportStatus.textContent = "Přidejte alespoň jeden záběr";
    else if (missing.length) ui.exportStatus.textContent = "Doplňte " + missing.join(", ");
    else ui.exportStatus.textContent = "Připraveno · " + state.shots.length + (state.shots.length === 1 ? " stránka" : " stránky");
  }
  function syncForm() {
    ui.project.value = state.metadata.project || ""; ui.borehole.value = state.metadata.borehole || "";
    ui.geologist.value = state.metadata.geologist || ""; ui.date.value = formatDate(state.metadata.date || localDateValue()); ui.nativeDate.value = state.metadata.date || localDateValue();
    ui.laneCount.value = String(state.laneCount || 3); ui.overflowToggle.checked = false;
    refreshMetadataSummary(); updateGrid();
  }
  function bindForm() {
    [["project", ui.project], ["borehole", ui.borehole], ["geologist", ui.geologist]].forEach(function (pair) {
      pair[1].addEventListener("input", function () {
        state.metadata[pair[0]] = pair[1].value; persist(); refreshMetadataSummary();
      });
      pair[1].addEventListener("change", function () {
        state.metadata[pair[0]] = pair[1].value; persist(); refreshMetadataSummary();
      });
    });
    function updateTypedDate() {
      state.metadata.date = parseCzechDate(ui.date.value);
      if (state.metadata.date) ui.nativeDate.value = state.metadata.date;
      persist(); refreshMetadataSummary();
    }
    ui.date.addEventListener("input", updateTypedDate);
    ui.date.addEventListener("change", updateTypedDate);
    ui.nativeDate.addEventListener("change", function () {
      if (!ui.nativeDate.value) return;
      ui.date.value = formatDate(ui.nativeDate.value); state.metadata.date = ui.nativeDate.value;
      persist(); refreshMetadataSummary();
    });
    ui.datePickerBtn.addEventListener("click", function () {
      try {
        if (ui.nativeDate.showPicker) ui.nativeDate.showPicker();
        else { ui.nativeDate.focus(); ui.nativeDate.click(); }
      } catch (error) { ui.nativeDate.focus(); ui.nativeDate.click(); }
    });
    ui.laneCount.addEventListener("change", function () { state.laneCount = Number(ui.laneCount.value) || 3; persist(); updateGrid(); });
    $("toggleDetails").addEventListener("click", function () {
      const button = $("toggleDetails"), expanded = button.getAttribute("aria-expanded") === "true";
      button.setAttribute("aria-expanded", String(!expanded)); $("projectFields").classList.toggle("collapsed", expanded);
    });
    $("toggleGrid").addEventListener("click", function () {
      gridVisible = !gridVisible; ui.grid.classList.toggle("grid-hidden", !gridVisible);
    });
  }
  function loadImage(blob) {
    return new Promise(function (resolve, reject) {
      const url = URL.createObjectURL(blob), image = new Image();
      image.onload = function () { URL.revokeObjectURL(url); resolve(image); };
      image.onerror = function () { URL.revokeObjectURL(url); reject(new Error("Fotografii se nepodařilo načíst.")); };
      image.src = url;
    });
  }
  function rotatedCanvas(image, angle, maxDimension) {
    const baseW = image.naturalWidth || image.width, baseH = image.naturalHeight || image.height;
    const scale = Math.min(1, maxDimension / Math.max(baseW, baseH));
    const w = Math.max(1, Math.round(baseW * scale)), h = Math.max(1, Math.round(baseH * scale));
    const normalizedAngle = ((angle % 360) + 360) % 360, swap = normalizedAngle === 90 || normalizedAngle === 270;
    const canvas = document.createElement("canvas");
    canvas.width = swap ? h : w; canvas.height = swap ? w : h;
    const ctx = canvas.getContext("2d");
    if (normalizedAngle === 90) { ctx.translate(canvas.width, 0); ctx.rotate(Math.PI / 2); ctx.drawImage(image, 0, 0, w, h); }
    else if (normalizedAngle === 180) { ctx.translate(canvas.width, canvas.height); ctx.rotate(Math.PI); ctx.drawImage(image, 0, 0, w, h); }
    else if (normalizedAngle === 270) { ctx.translate(0, canvas.height); ctx.rotate(-Math.PI / 2); ctx.drawImage(image, 0, 0, w, h); }
    else ctx.drawImage(image, 0, 0, w, h);
    return canvas;
  }
  function fullCrop() { return { x: 0, y: 0, w: 1, h: 1 }; }
  function drawEditorPreview() {
    if (!editor || !editor.image) return;
    const preview = rotatedCanvas(editor.image, editor.rotation, 1500), canvas = ui.editorCanvas;
    canvas.width = preview.width; canvas.height = preview.height;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(preview, 0, 0);
    const crop = editor.crop || fullCrop(), x = crop.x * canvas.width, y = crop.y * canvas.height;
    const w = crop.w * canvas.width, h = crop.h * canvas.height;
    ctx.fillStyle = "rgba(17, 30, 22, .43)";
    ctx.fillRect(0, 0, canvas.width, Math.max(0, y));
    ctx.fillRect(0, y + h, canvas.width, Math.max(0, canvas.height - y - h));
    ctx.fillRect(0, y, Math.max(0, x), h);
    ctx.fillRect(x + w, y, Math.max(0, canvas.width - x - w), h);
    ctx.strokeStyle = "#f1c98e"; ctx.lineWidth = Math.max(2, canvas.width / 650);
    ctx.setLineDash([Math.max(5, canvas.width / 170), Math.max(3, canvas.width / 300)]);
    ctx.strokeRect(x, y, w, h); ctx.setLineDash([]);
  }
  function pointerPoint(event) {
    const rect = ui.editorCanvas.getBoundingClientRect();
    return { x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)), y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)) };
  }
  function bindCropPointer() {
    let start = null;
    ui.editorCanvas.addEventListener("pointerdown", function (event) {
      if (!editor) return;
      event.preventDefault(); ui.editorCanvas.setPointerCapture(event.pointerId);
      start = pointerPoint(event); editor.crop = { x: start.x, y: start.y, w: 0, h: 0 }; editor.dragging = true;
      drawEditorPreview();
    });
    ui.editorCanvas.addEventListener("pointermove", function (event) {
      if (!editor || !editor.dragging || !start) return;
      const point = pointerPoint(event);
      editor.crop = { x: Math.min(start.x, point.x), y: Math.min(start.y, point.y), w: Math.abs(point.x - start.x), h: Math.abs(point.y - start.y) };
      drawEditorPreview();
    });
    function finish(event) {
      if (!editor || !editor.dragging || !start) return;
      const point = pointerPoint(event);
      const crop = { x: Math.min(start.x, point.x), y: Math.min(start.y, point.y), w: Math.abs(point.x - start.x), h: Math.abs(point.y - start.y) };
      editor.dragging = false; editor.crop = crop.w > .04 && crop.h > .04 ? crop : fullCrop();
      start = null; drawEditorPreview();
    }
    ui.editorCanvas.addEventListener("pointerup", finish);
    ui.editorCanvas.addEventListener("pointercancel", finish);
  }
  async function openEditor(blob, shot) {
    try {
      const image = await loadImage(blob);
      editor = {
        id: shot ? shot.id : null, image: image, sourceBlob: blob,
        lanes: shot ? shot.lanes : Number(ui.laneCount.value || 3),
        overflow: shot ? !!shot.overflow : !!ui.overflowToggle.checked,
        rotation: 0, crop: fullCrop(), dragging: false
      };
      ui.editorLaneCount.value = String(editor.lanes); ui.editorOverflow.checked = editor.overflow;
      ui.editorModal.hidden = false; document.body.style.overflow = "hidden";
      const index = shot ? state.shots.findIndex(function (s) { return s.id === shot.id; }) + 1 : 0;
      $("editorTitle").textContent = shot ? "Upravit záběr " + String(index).padStart(2, "0") : "Zkontrolovat fotografii";
      drawEditorPreview(); $("savePhoto").focus();
    } catch (error) { showToast(error.message || "Snímek se nepodařilo otevřít."); }
  }
  function closeEditor() {
    ui.editorModal.hidden = true; document.body.style.overflow = "";
    if (editor && editor.image && editor.image.src) editor.image.src = "";
    editor = null;
  }
  async function renderedBlob(sourceBlob, rotation, crop, maxDimension) {
    const image = await loadImage(sourceBlob), oriented = rotatedCanvas(image, rotation || 0, maxDimension || 2600);
    const box = crop || fullCrop();
    const sx = Math.max(0, Math.min(oriented.width - 1, Math.floor(box.x * oriented.width)));
    const sy = Math.max(0, Math.min(oriented.height - 1, Math.floor(box.y * oriented.height)));
    const sw = Math.max(1, Math.min(oriented.width - sx, Math.round(box.w * oriented.width)));
    const sh = Math.max(1, Math.min(oriented.height - sy, Math.round(box.h * oriented.height)));
    const output = document.createElement("canvas"); output.width = sw; output.height = sh;
    output.getContext("2d").drawImage(oriented, sx, sy, sw, sh, 0, 0, sw, sh);
    return new Promise(function (resolve, reject) {
      output.toBlob(function (blob) {
        if (blob) resolve(blob); else reject(new Error("Upravený snímek se nepodařilo připravit."));
      }, "image/jpeg", .93);
    });
  }
  async function saveEditor() {
    if (!editor) return;
    const current = editor; $("savePhoto").disabled = true;
    try {
      const cropped = await renderedBlob(current.sourceBlob, current.rotation, current.crop, 2600);
      const shot = {
        id: current.id || newId(),
        lanes: Math.min(6, Math.max(1, Number(ui.editorLaneCount.value) || current.lanes)),
        overflow: !!ui.editorOverflow.checked,
        capturedAt: current.id ? ((state.shots.find(function (s) { return s.id === current.id; }) || {}).capturedAt) : new Date().toISOString(),
        blob: cropped
      };
      await dbPut({ id: shot.id, blob: cropped });
      if (current.id) {
        const index = state.shots.findIndex(function (s) { return s.id === current.id; });
        if (index >= 0) state.shots[index] = shot;
      } else state.shots.push(shot);
      if (shotUrls.has(shot.id)) { URL.revokeObjectURL(shotUrls.get(shot.id)); shotUrls.delete(shot.id); }
      if (!current.id) ui.overflowToggle.checked = false;
      closeEditor(); persist(); renderShots(); updateGrid();
      showToast(current.id ? "Záběr byl upraven." : "Záběr uložen v pořadí.");
    } catch (error) { showToast(error.message || "Záběr se nepodařilo uložit."); }
    finally { $("savePhoto").disabled = false; }
  }
  async function editShot(id) {
    const shot = state.shots.find(function (item) { return item.id === id; });
    if (shot) await openEditor(shot.blob, shot);
  }
  async function removeShot(id) {
    const shot = state.shots.find(function (item) { return item.id === id; });
    if (!shot) return;
    try { await dbDelete(id); } catch (error) { /* The in-memory record can still be removed. */ }
    if (shotUrls.has(id)) { URL.revokeObjectURL(shotUrls.get(id)); shotUrls.delete(id); }
    state.shots = state.shots.filter(function (item) { return item.id !== id; });
    persist(); renderShots(); updateGrid(); showToast("Fotografie byla odebrána.");
  }
  function moveShot(id, direction) {
    const index = state.shots.findIndex(function (shot) { return shot.id === id; }), target = index + direction;
    if (index < 0 || target < 0 || target >= state.shots.length) return;
    const item = state.shots.splice(index, 1)[0]; state.shots.splice(target, 0, item);
    persist(); renderShots(); updateGrid();
  }
  async function addGalleryFiles(files) {
    const selected = Array.from(files || []).filter(function (file) { return file.type.indexOf("image/") === 0; });
    if (!selected.length) return;
    try {
      for (const file of selected) {
        const id = newId(), blob = file.slice(0, file.size, file.type || "image/jpeg");
        const shot = {
          id: id, lanes: Number(ui.laneCount.value || 3), overflow: !!ui.overflowToggle.checked,
          capturedAt: new Date().toISOString(), blob: blob
        };
        await dbPut({ id: id, blob: blob }); state.shots.push(shot);
      }
      persist(); renderShots(); updateGrid();
      showToast(selected.length === 1 ? "Fotografie přidána. Klepnutím na „upravit“ ji můžete oříznout." : "Přidáno " + selected.length + " fotografií. Zkontrolujte jejich pořadí.");
    } catch (error) { showToast(error.message || "Fotografie se nepodařilo přidat."); }
    finally { ui.photoInput.value = ""; }
  }
  async function toggleCamera() {
    if (cameraStream) {
      cameraStream.getTracks().forEach(function (track) { track.stop(); }); cameraStream = null;
      ui.cameraFrame.classList.remove("camera-active"); ui.cameraLabel.textContent = "PŘIPRAVENO K FOCENÍ";
      ui.cameraButtonText.textContent = "Spustit kameru"; return;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showToast("Fotoaparát vyžaduje bezpečné připojení. Použijte galerii nebo otevřete aplikaci přes HTTPS."); return;
    }
    try {
      cameraStream = await navigator.mediaDevices.getUserMedia({
        audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: 2560 }, height: { ideal: 1440 } }
      });
      ui.video.srcObject = cameraStream; await ui.video.play();
      ui.cameraFrame.classList.add("camera-active"); ui.cameraLabel.textContent = "ŽIVÝ NÁHLED";
      ui.cameraButtonText.textContent = "Vyfotit jádro";
    } catch (error) { showToast("Kamera není dostupná. Povolte přístup, nebo přidejte fotku z galerie."); }
  }
  async function capturePhoto() {
    if (!cameraStream) { await toggleCamera(); return; }
    const video = ui.video, canvas = ui.captureCanvas;
    const width = video.videoWidth || 1600, height = video.videoHeight || 1200;
    canvas.width = width; canvas.height = height;
    canvas.getContext("2d").drawImage(video, 0, 0, width, height);
    const blob = await new Promise(function (resolve) { canvas.toBlob(resolve, "image/jpeg", .94); });
    if (!blob) { showToast("Snímek z kamery se nepodařilo připravit."); return; }
    openEditor(blob, null);
  }
  function xmlElement(doc, namespace, qualifiedName, attrs) {
    const element = doc.createElementNS(namespace, qualifiedName);
    if (attrs) Object.keys(attrs).forEach(function (key) { element.setAttribute(key, String(attrs[key])); });
    return element;
  }
  function setNamespaces(xmlDoc) {
    const root = xmlDoc.documentElement;
    Object.keys(NS).forEach(function (prefix) {
      if (prefix === "rel" || prefix === "ct") return;
      root.setAttributeNS("http://www.w3.org/2000/xmlns/", "xmlns:" + prefix, NS[prefix]);
    });
  }
  function addFontProps(doc, runProps, options) {
    runProps.appendChild(xmlElement(doc, NS.w, "w:rFonts", {
      "w:ascii": "Arial", "w:hAnsi": "Arial", "w:eastAsia": "Arial", "w:cs": "Arial"
    }));
    if (options.bold) runProps.appendChild(xmlElement(doc, NS.w, "w:b"));
    if (options.color) runProps.appendChild(xmlElement(doc, NS.w, "w:color", { "w:val": options.color }));
    runProps.appendChild(xmlElement(doc, NS.w, "w:sz", { "w:val": String(options.size || 22) }));
    runProps.appendChild(xmlElement(doc, NS.w, "w:szCs", { "w:val": String(options.size || 22) }));
  }
  function addRun(doc, paragraph, text, options) {
    const opts = options || {}, run = xmlElement(doc, NS.w, "w:r"), rPr = xmlElement(doc, NS.w, "w:rPr");
    addFontProps(doc, rPr, opts);
    if (opts.border) rPr.appendChild(xmlElement(doc, NS.w, "w:bdr", {
      "w:val": "single", "w:sz": "8", "w:space": "5", "w:color": "222222"
    }));
    run.appendChild(rPr);
    const t = xmlElement(doc, NS.w, "w:t");
    if (/^\s|\s$/.test(text)) t.setAttributeNS("http://www.w3.org/XML/1998/namespace", "xml:space", "preserve");
    t.appendChild(doc.createTextNode(String(text))); run.appendChild(t); paragraph.appendChild(run);
    return run;
  }
  function addParagraph(doc, body, text, options) {
    const opts = options || {}, paragraph = xmlElement(doc, NS.w, "w:p"), pPr = xmlElement(doc, NS.w, "w:pPr");
    if (opts.align) pPr.appendChild(xmlElement(doc, NS.w, "w:jc", { "w:val": opts.align }));
    if (opts.spaceBefore !== undefined || opts.spaceAfter !== undefined) {
      pPr.appendChild(xmlElement(doc, NS.w, "w:spacing", {
        "w:before": String(opts.spaceBefore || 0), "w:after": String(opts.spaceAfter || 0),
        "w:line": String(opts.line || 240), "w:lineRule": "auto"
      }));
    }
    if (opts.pageBreak) pPr.appendChild(xmlElement(doc, NS.w, "w:pageBreakBefore"));
    if (opts.keepNext) pPr.appendChild(xmlElement(doc, NS.w, "w:keepNext"));
    if (opts.left) pPr.appendChild(xmlElement(doc, NS.w, "w:ind", { "w:left": String(opts.left) }));
    if (pPr.childNodes.length) paragraph.appendChild(pPr);
    if (opts.border) {
      const run = xmlElement(doc, NS.w, "w:r"), rPr = xmlElement(doc, NS.w, "w:rPr");
      addFontProps(doc, rPr, opts);
      rPr.appendChild(xmlElement(doc, NS.w, "w:bdr", { "w:val": "single", "w:sz": "10", "w:space": "7", "w:color": "202421" }));
      run.appendChild(rPr);
      const t = xmlElement(doc, NS.w, "w:t");
      t.setAttributeNS("http://www.w3.org/XML/1998/namespace", "xml:space", "preserve");
      t.appendChild(doc.createTextNode(String(text))); run.appendChild(t); paragraph.appendChild(run);
    } else addRun(doc, paragraph, text, opts);
    body.appendChild(paragraph); return paragraph;
  }
  function addEmptyParagraph(doc, body, after) {
    const p = xmlElement(doc, NS.w, "w:p"), pPr = xmlElement(doc, NS.w, "w:pPr");
    pPr.appendChild(xmlElement(doc, NS.w, "w:spacing", {
      "w:before": "0", "w:after": String(after || 0), "w:line": "180", "w:lineRule": "auto"
    }));
    p.appendChild(pPr); body.appendChild(p);
  }
  function buildImageDrawing(doc, relationshipId, widthEmu, heightEmu, number, description) {
    const drawing = xmlElement(doc, NS.w, "w:drawing");
    const inline = xmlElement(doc, NS.wp, "wp:inline", { distT: "0", distB: "0", distL: "0", distR: "0" });
    inline.appendChild(xmlElement(doc, NS.wp, "wp:extent", { cx: widthEmu, cy: heightEmu }));
    inline.appendChild(xmlElement(doc, NS.wp, "wp:effectExtent", { l: "0", t: "0", r: "0", b: "0" }));
    inline.appendChild(xmlElement(doc, NS.wp, "wp:docPr", { id: number, name: "Fotografie " + number, descr: description }));
    const frame = xmlElement(doc, NS.wp, "wp:cNvGraphicFramePr");
    frame.appendChild(xmlElement(doc, NS.a, "a:graphicFrameLocks", { noChangeAspect: "1" }));
    inline.appendChild(frame);
    const graphic = xmlElement(doc, NS.a, "a:graphic");
    const data = xmlElement(doc, NS.a, "a:graphicData", { uri: NS.pic });
    const pic = xmlElement(doc, NS.pic, "pic:pic");
    const nv = xmlElement(doc, NS.pic, "pic:nvPicPr");
    nv.appendChild(xmlElement(doc, NS.pic, "pic:cNvPr", { id: number, name: "Fotografie " + number, descr: description }));
    nv.appendChild(xmlElement(doc, NS.pic, "pic:cNvPicPr"));
    pic.appendChild(nv);
    const blipFill = xmlElement(doc, NS.pic, "pic:blipFill");
    blipFill.appendChild(xmlElement(doc, NS.a, "a:blip", { "r:embed": relationshipId }));
    const stretch = xmlElement(doc, NS.a, "a:stretch");
    stretch.appendChild(xmlElement(doc, NS.a, "a:fillRect")); blipFill.appendChild(stretch); pic.appendChild(blipFill);
    const shape = xmlElement(doc, NS.pic, "pic:spPr"), transform = xmlElement(doc, NS.a, "a:xfrm");
    transform.appendChild(xmlElement(doc, NS.a, "a:off", { x: "0", y: "0" }));
    transform.appendChild(xmlElement(doc, NS.a, "a:ext", { cx: widthEmu, cy: heightEmu }));
    shape.appendChild(transform);
    const geometry = xmlElement(doc, NS.a, "a:prstGeom", { prst: "rect" });
    geometry.appendChild(xmlElement(doc, NS.a, "a:avLst")); shape.appendChild(geometry); pic.appendChild(shape);
    data.appendChild(pic); graphic.appendChild(data); inline.appendChild(graphic); drawing.appendChild(inline);
    return drawing;
  }
  function addPictureParagraph(doc, cell, relationshipId, widthEmu, heightEmu, number, description) {
    const paragraph = xmlElement(doc, NS.w, "w:p"), pPr = xmlElement(doc, NS.w, "w:pPr");
    pPr.appendChild(xmlElement(doc, NS.w, "w:jc", { "w:val": "center" }));
    pPr.appendChild(xmlElement(doc, NS.w, "w:spacing", { "w:before": "0", "w:after": "0", "w:line": "180", "w:lineRule": "auto" }));
    paragraph.appendChild(pPr);
    const run = xmlElement(doc, NS.w, "w:r");
    run.appendChild(buildImageDrawing(doc, relationshipId, widthEmu, heightEmu, number, description));
    paragraph.appendChild(run); cell.appendChild(paragraph);
  }
  function makeCell(doc, width, options) {
    const cell = xmlElement(doc, NS.w, "w:tc"), tcPr = xmlElement(doc, NS.w, "w:tcPr");
    tcPr.appendChild(xmlElement(doc, NS.w, "w:tcW", { "w:w": width, "w:type": "dxa" }));
    const margins = xmlElement(doc, NS.w, "w:tcMar");
    ["top", "left", "bottom", "right"].forEach(function (side) {
      margins.appendChild(xmlElement(doc, NS.w, "w:" + side, { "w:w": "0", "w:type": "dxa" }));
    });
    tcPr.appendChild(margins); tcPr.appendChild(xmlElement(doc, NS.w, "w:vAlign", { "w:val": "center" })); cell.appendChild(tcPr);
    if (options && options.text !== undefined) {
      const p = xmlElement(doc, NS.w, "w:p"), pPr = xmlElement(doc, NS.w, "w:pPr");
      pPr.appendChild(xmlElement(doc, NS.w, "w:jc", { "w:val": options.align || "center" }));
      pPr.appendChild(xmlElement(doc, NS.w, "w:spacing", { "w:before": "0", "w:after": "0", "w:line": "220", "w:lineRule": "auto" }));
      p.appendChild(pPr);
      const r = xmlElement(doc, NS.w, "w:r"), rPr = xmlElement(doc, NS.w, "w:rPr");
      addFontProps(doc, rPr, { size: 20, color: "666E69" }); r.appendChild(rPr);
      const t = xmlElement(doc, NS.w, "w:t"); t.appendChild(doc.createTextNode(String(options.text)));
      r.appendChild(t); p.appendChild(r); cell.appendChild(p);
    }
    return cell;
  }
  function buildPhotoTable(doc, body, rows, widthEmu, rowHeightEmu, firstRelation, description, shotIndex) {
    const table = xmlElement(doc, NS.w, "w:tbl"), props = xmlElement(doc, NS.w, "w:tblPr");
    props.appendChild(xmlElement(doc, NS.w, "w:tblW", { "w:w": "9900", "w:type": "dxa" }));
    props.appendChild(xmlElement(doc, NS.w, "w:jc", { "w:val": "center" }));
    props.appendChild(xmlElement(doc, NS.w, "w:tblLayout", { "w:type": "fixed" }));
    const borders = xmlElement(doc, NS.w, "w:tblBorders");
    ["top", "left", "bottom", "right", "insideH", "insideV"].forEach(function (side) {
      borders.appendChild(xmlElement(doc, NS.w, "w:" + side, { "w:val": "nil" }));
    });
    props.appendChild(borders); table.appendChild(props);
    const grid = xmlElement(doc, NS.w, "w:tblGrid");
    [700, 8500, 700].forEach(function (width) { grid.appendChild(xmlElement(doc, NS.w, "w:gridCol", { "w:w": width })); });
    table.appendChild(grid);
    for (let rowIndex = 0; rowIndex < rows; rowIndex++) {
      const tr = xmlElement(doc, NS.w, "w:tr"), trPr = xmlElement(doc, NS.w, "w:trPr");
      trPr.appendChild(xmlElement(doc, NS.w, "w:cantSplit")); tr.appendChild(trPr);
      const startDepth = startMeter(shotIndex) + rowIndex;
      const left = makeCell(doc, 700, { text: formatMeter(startDepth) + " (m)" });
      const middle = makeCell(doc, 8500);
      const right = makeCell(doc, 700, { text: formatMeter(startDepth + 1) + " (m)" });
      addPictureParagraph(doc, middle, firstRelation + rowIndex, widthEmu, rowHeightEmu, 100 + shotIndex * 10 + rowIndex,
        description + " — " + formatMeter(startDepth) + " až " + formatMeter(startDepth + 1) + " m");
      tr.append(left, middle, right); table.appendChild(tr);
    }
    body.appendChild(table); addEmptyParagraph(doc, body, 0);
  }
  function addImageRelationship(relsDoc, relationId, fileName) {
    relsDoc.documentElement.appendChild(xmlElement(relsDoc, NS.rel, "Relationship", {
      Id: relationId,
      Type: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/image",
      Target: "media/" + fileName
    }));
  }
  async function sliceImage(blob, part, count) {
    const image = await loadImage(blob), width = image.naturalWidth || image.width, height = image.naturalHeight || image.height;
    const top = Math.floor(height * part / count), bottom = Math.floor(height * (part + 1) / count);
    const canvas = document.createElement("canvas"); canvas.width = width; canvas.height = Math.max(1, bottom - top);
    canvas.getContext("2d").drawImage(image, 0, top, width, bottom - top, 0, 0, width, bottom - top);
    return new Promise(function (resolve, reject) {
      canvas.toBlob(function (result) {
        if (result) resolve(result); else reject(new Error("Fotografii se nepodařilo rozdělit podle žlabů."));
      }, "image/jpeg", .92);
    });
  }
  async function imageSize(blob) {
    const image = await loadImage(blob);
    return { width: image.naturalWidth || image.width, height: image.naturalHeight || image.height };
  }
  async function buildWordDocument() {
    const parser = new DOMParser();
    const docXml = parser.parseFromString(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<w:document xmlns:w="' + NS.w + '" xmlns:r="' + NS.r + '" xmlns:wp="' + NS.wp + '" xmlns:a="' + NS.a + '" xmlns:pic="' + NS.pic + '">' +
      '<w:body><w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="720" w:right="900" w:bottom="720" w:left="900" w:header="360" w:footer="360" w:gutter="0"/></w:sectPr></w:body></w:document>',
      "application/xml"
    );
    const relsXml = parser.parseFromString(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="' + NS.rel + '"></Relationships>',
      "application/xml"
    );
    const rootRelsXml = parser.parseFromString(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="' + NS.rel + '"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
      "application/xml"
    );
    const typesXml = parser.parseFromString(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="' + NS.ct + '">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Default Extension="jpg" ContentType="image/jpeg"/>' +
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
      '</Types>',
      "application/xml"
    );
    if (docXml.getElementsByTagName("parsererror").length) throw new Error("Prázdný dokument Wordu se nepodařilo připravit.");
    setNamespaces(docXml);
    const zip = new JSZip();
    const body = docXml.getElementsByTagNameNS(NS.w, "body")[0];
    const sectPr = Array.from(body.childNodes).find(function (child) {
      return child.nodeType === 1 && child.localName === "sectPr";
    });
    while (body.firstChild) body.removeChild(body.firstChild);
    const relRoot = relsXml.documentElement;
    let maxRid = 0;
    Array.from(relRoot.children).forEach(function (rel) {
      const match = /^rId(\d+)$/.exec(rel.getAttribute("Id") || "");
      if (match) maxRid = Math.max(maxRid, Number(match[1]));
    });
    const typesRoot = typesXml.documentElement;
    if (!Array.from(typesRoot.children).some(function (element) {
      return element.localName === "Default" && element.getAttribute("Extension") === "jpg";
    })) typesRoot.appendChild(xmlElement(typesXml, NS.ct, "Default", { Extension: "jpg", ContentType: "image/jpeg" }));

    let imageNo = 0;
    const metadata = {
      project: ui.project.value.trim(), borehole: ui.borehole.value.trim(),
      geologist: ui.geologist.value.trim(), date: parseCzechDate(ui.date.value)
    };
    const depthText = formatMeter(totalMeters());
    for (let shotIndex = 0; shotIndex < state.shots.length; shotIndex++) {
      const shot = state.shots[shotIndex];
      addParagraph(docXml, body, "Fotodokumentace vrtného jádra", {
        align: "center", bold: true, color: "7a7f7d", size: 48, spaceAfter: 85, pageBreak: shotIndex > 0
      });
      addParagraph(docXml, body, "Akce: " + metadata.project, {
        align: "center", bold: true, color: "777e7b", size: 34, spaceAfter: 55, keepNext: true
      });
      addParagraph(docXml, body, "Sonda: " + metadata.borehole, {
        align: "center", bold: true, color: "777e7b", size: 23, spaceAfter: 20, keepNext: true
      });
      addParagraph(docXml, body, "Dokumentoval: " + metadata.geologist, {
        align: "center", color: "777e7b", size: 22, spaceAfter: 20
      });
      addParagraph(docXml, body, "Datum: " + formatDate(metadata.date), {
        align: "center", color: "777e7b", size: 22, spaceAfter: 20
      });
      addParagraph(docXml, body, "Hloubka: 0,0 – " + depthText + " m p.t.", {
        align: "center", color: "777e7b", size: 22, spaceAfter: 90
      });
      addParagraph(docXml, body, metadata.borehole, {
        align: "left", bold: true, color: "161a17", size: 30, spaceBefore: 180, spaceAfter: 100, border: true
      });

      const photoBlob = await renderedBlob(shot.blob, 0, fullCrop(), 2600);
      const dimensions = await imageSize(photoBlob), aspect = dimensions.width / dimensions.height;
      let widthEmu = Math.round(15 * 360000);
      const maxHeightEmu = Math.round(16.2 * 360000);
      if (widthEmu / aspect > maxHeightEmu) widthEmu = Math.round(maxHeightEmu * aspect);
      const heightEmu = Math.round(widthEmu / aspect), rowHeightEmu = Math.round(heightEmu / shot.lanes);
      const firstRelation = "rId" + (maxRid + 1);
      for (let part = 0; part < shot.lanes; part++) {
        const piece = await sliceImage(photoBlob, part, shot.lanes);
        const pieceName = "image" + (++imageNo) + ".jpg";
        const relationId = "rId" + (maxRid + 1 + part);
        zip.file("word/media/" + pieceName, piece);
        addImageRelationship(relsXml, relationId, pieceName);
      }
      maxRid += shot.lanes;
      buildPhotoTable(docXml, body, shot.lanes, widthEmu, rowHeightEmu, firstRelation,
        "Vrtné jádro " + metadata.borehole, shotIndex);
      if (shot.overflow) addParagraph(docXml, body, "Jádro přesahuje žlab.", {
        align: "left", color: "777e7b", size: 18, spaceBefore: 20, spaceAfter: 0
      });
    }
    if (sectPr) body.appendChild(sectPr);
    zip.file("_rels/.rels", new XMLSerializer().serializeToString(rootRelsXml));
    zip.file("word/document.xml", new XMLSerializer().serializeToString(docXml));
    zip.file("word/_rels/document.xml.rels", new XMLSerializer().serializeToString(relsXml));
    zip.file("[Content_Types].xml", new XMLSerializer().serializeToString(typesXml));
    return zip.generateAsync({
      type: "blob",
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      compression: "DEFLATE", compressionOptions: { level: 5 }
    });
  }
  async function exportWord() {
    if (ui.exportBtn.disabled) return;
    ui.exportBtn.disabled = true; ui.exportBtn.classList.add("is-loading");
    ui.exportStatus.textContent = "Připravuji dokument…";
    try {
      const blob = await buildWordDocument();
      const filenamePart = (ui.borehole.value.trim() || "vrt")
        .replace(/[^\p{L}\p{N}_-]+/gu, "_").replace(/^_+|_+$/g, "");
      const url = URL.createObjectURL(blob), anchor = document.createElement("a");
      anchor.href = url; anchor.download = "Fotodokumentace_" + filenamePart + "_" + state.metadata.date + ".docx";
      document.body.appendChild(anchor); anchor.click(); anchor.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 30000);
      showToast("Fotodokumentace Word byla stažena.");
    } catch (error) {
      console.error(error); showToast(error.message || "Export Wordu se nepodařil.");
    } finally {
      ui.exportBtn.classList.remove("is-loading"); updateExportState();
    }
  }
  function bindButtons() {
    ui.cameraBtn.addEventListener("click", function () {
      if (cameraStream) capturePhoto(); else toggleCamera();
    });
    $("galleryBtn").addEventListener("click", function () { ui.photoInput.click(); });
    ui.photoInput.addEventListener("change", function () { addGalleryFiles(ui.photoInput.files); });
    $("exportBtn").addEventListener("click", exportWord);
    $("closeEditor").addEventListener("click", closeEditor);
    $("cancelEditor").addEventListener("click", closeEditor);
    $("savePhoto").addEventListener("click", saveEditor);
    $("rotateLeft").addEventListener("click", function () {
      if (!editor) return;
      editor.rotation = (editor.rotation + 270) % 360; editor.crop = fullCrop(); drawEditorPreview();
    });
    $("rotateRight").addEventListener("click", function () {
      if (!editor) return;
      editor.rotation = (editor.rotation + 90) % 360; editor.crop = fullCrop(); drawEditorPreview();
    });
    $("resetCrop").addEventListener("click", function () {
      if (!editor) return;
      editor.crop = fullCrop(); drawEditorPreview();
    });
    $("newSessionBtn").addEventListener("click", async function () {
      if (state.shots.length && !window.confirm("Začít nový záznam? Uložené fotografie se z tohoto zařízení odstraní.")) return;
      if (cameraStream) { cameraStream.getTracks().forEach(function (track) { track.stop(); }); cameraStream = null; }
      try { await dbClear(); } catch (error) { /* Continue with a clean visible record. */ }
      shotUrls.forEach(function (url) { URL.revokeObjectURL(url); }); shotUrls.clear();
      state.metadata = { project: "", borehole: "", geologist: "", date: localDateValue() };
      state.laneCount = 3; state.shots = [];
      persist(); syncForm(); renderShots(); updateGrid();
      ui.cameraFrame.classList.remove("camera-active");
      ui.cameraLabel.textContent = "PŘIPRAVENO K FOCENÍ"; ui.cameraButtonText.textContent = "Spustit kameru";
      showToast("Nový záznam je připraven.");
    });
    $("helpBtn").addEventListener("click", function () {
      showToast("Vyberte počet žlabů, srovnejte je s mřížkou, vyfoťte je a potvrďte ořez.");
    });
    $("overflowInfo").addEventListener("click", function () {
      showToast("Přesah označte, když kus vrtného jádra pokračuje mimo žlab. Do Wordu se přidá poznámka.");
    });
    ui.editorLaneCount.addEventListener("change", function () {
      if (editor) editor.lanes = Number(ui.editorLaneCount.value) || 1;
    });
    ui.editorOverflow.addEventListener("change", function () {
      if (editor) editor.overflow = ui.editorOverflow.checked;
    });
    ui.editorModal.addEventListener("click", function (event) {
      if (event.target === ui.editorModal) closeEditor();
    });
    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape" && !ui.editorModal.hidden) closeEditor();
    });
    $("connectionText").textContent = navigator.onLine ? "Připraveno i offline" : "Offline připraveno";
    window.addEventListener("online", function () { $("connectionText").textContent = "Připraveno i offline"; });
    window.addEventListener("offline", function () { $("connectionText").textContent = "Offline připraveno"; });
    window.addEventListener("pagehide", function () {
      if (cameraStream) cameraStream.getTracks().forEach(function (track) { track.stop(); });
    });
  }
  async function init() {
    await restore();
    syncForm(); bindForm(); bindCropPointer(); bindButtons(); renderShots(); updateGrid();
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("service-worker.js").then(function (registration) {
        if (registration.update) registration.update().catch(function () {});
      }).catch(function () {});
    }
  }
  init();
}());





