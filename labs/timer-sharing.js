"use strict";

(() => {
  const shareButton = document.getElementById("shareTimersBtn");
  const dialog = document.getElementById("timerShareDialog");
  let pendingRows = null;
  let shareCandidates = [];

  function getEmojiLabels() {
    return Array.from(document.querySelectorAll('.label-picker input[name="labelType"]'))
      .map(input => input.value)
      .filter(value => value !== "text");
  }

  function getActiveShareItems() {
    const now = Date.now();
    const emojis = getEmojiLabels();
    return timers
      .filter(timer => {
        if (timer.repeat === true) {
          const seconds = Number(timer.repeatIntervalSeconds);
          return Number.isSafeInteger(seconds) && seconds > 0 && Number.isFinite(timer.target);
        }
        return timer.completed !== true && Number.isFinite(timer.target) && timer.target > now;
      })
      .map(timer => {
        const interval = timer.repeat === true ? Number(timer.repeatIntervalSeconds) : 0;
        let target = Math.round(timer.target);
        if (interval > 0 && target <= now) {
          target += (Math.floor((now - target) / (interval * 1000)) + 1) * interval * 1000;
        }
        const labelType = timer.labelType === "text" ? "text" : "emoji";
        const labelText = String(timer.labelText || "");
        let row;
        if (labelType === "text") {
          row = [target, interval, 0, labelText];
        } else {
          const emojiIndex = emojis.indexOf(labelText) + 1;
          row = emojiIndex > 0
            ? [target, interval, emojiIndex]
            : [target, interval, 0, labelText];
        }
        return { row, labelType, labelText, target, interval, repeat: interval > 0 };
      });
  }

  function encodePayload(rows) {
    const bytes = new TextEncoder().encode(JSON.stringify([1, rows]));
    let binary = "";
    for (let offset = 0; offset < bytes.length; offset += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
    }
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
  }

  function decodePayload(token) {
    if (!/^[A-Za-z0-9_-]+$/.test(token) || token.length > 30000) {
      throw new Error("共有URLの形式が正しくありません。");
    }
    const base64 = token.replace(/-/g, "+").replace(/_/g, "/");
    const binary = atob(base64 + "=".repeat((4 - base64.length % 4) % 4));
    const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
    const payload = JSON.parse(new TextDecoder().decode(bytes));
    if (!Array.isArray(payload) || payload[0] !== 1 || !Array.isArray(payload[1]) || payload[1].length > 500) {
      throw new Error("共有データを読み取れません。");
    }

    const emojis = getEmojiLabels();
    return payload[1].map(row => {
      if (!Array.isArray(row) || (row.length !== 3 && row.length !== 4)) {
        throw new Error("共有データを読み取れません。");
      }
      const target = Number(row[0]);
      const interval = Number(row[1]);
      const labelKind = Number(row[2]);
      if (!Number.isSafeInteger(target) || !Number.isFinite(new Date(target).getTime()) ||
          !Number.isSafeInteger(interval) || interval < 0 || interval * 1000 > Number.MAX_SAFE_INTEGER ||
          !Number.isSafeInteger(labelKind) || labelKind < 0) {
        throw new Error("共有データの内容が正しくありません。");
      }
      if (labelKind === 0) {
        if (row.length !== 4 || typeof row[3] !== "string" || Array.from(row[3]).length > 50) {
          throw new Error("共有データの内容が正しくありません。");
        }
        return { target, interval, labelType: "text", labelText: row[3] };
      }
      if (row.length !== 3) {
        throw new Error("共有データの内容が正しくありません。");
      }
      return { target, interval, labelType: "emoji", labelText: emojis[labelKind - 1] || "?" };
    });
  }

  function resolveRow(row, now = Date.now()) {
    if (row.interval > 0) {
      const intervalMs = row.interval * 1000;
      let target = row.target;
      if (target <= now) target += (Math.floor((now - target) / intervalMs) + 1) * intervalMs;
      if (!Number.isSafeInteger(target) || !Number.isFinite(new Date(target).getTime())) return null;
      return { ...row, target, repeat: true };
    }
    if (row.target <= now) return null;
    return { ...row, target: row.target, repeat: false };
  }

  function drawQr(url) {
    const container = document.getElementById("timerShareQr");
    const error = document.getElementById("timerShareQrError");
    container.replaceChildren();
    error.hidden = true;
    try {
      const qr = qrcodegen.QrCode.encodeText(url, qrcodegen.QrCode.Ecc.MEDIUM);
      const quietZone = 4;
      const size = qr.size + quietZone * 2;
      const ns = "http://www.w3.org/2000/svg";
      const svg = document.createElementNS(ns, "svg");
      svg.setAttribute("viewBox", `0 0 ${size} ${size}`);
      svg.setAttribute("role", "img");
      svg.setAttribute("aria-label", "共有URLのQRコード");
      const background = document.createElementNS(ns, "rect");
      background.setAttribute("width", String(size));
      background.setAttribute("height", String(size));
      background.setAttribute("fill", "#ffffff");
      const path = document.createElementNS(ns, "path");
      let pathData = "";
      for (let y = 0; y < qr.size; y++) {
        for (let x = 0; x < qr.size; x++) {
          if (qr.getModule(x, y)) pathData += `M${x + quietZone},${y + quietZone}h1v1h-1z`;
        }
      }
      path.setAttribute("d", pathData);
      path.setAttribute("fill", "#000000");
      svg.append(background, path);
      container.appendChild(svg);
    } catch (error) {
      error.textContent = "URLが長いためQRコードを作れません。URLをコピーして共有してください。";
      error.hidden = false;
    }
  }

  function showDialog(mode) {
    document.getElementById("timerShareCreatePane").hidden = mode !== "create";
    document.getElementById("timerShareImportPane").hidden = mode !== "import";
    if (!dialog.open) dialog.showModal();
  }

  function updateCreateShareOutput() {
    const description = document.getElementById("timerShareDescription");
    const qr = document.getElementById("timerShareQr");
    const qrError = document.getElementById("timerShareQrError");
    const urlInput = document.getElementById("timerShareUrl");
    const urlLength = document.getElementById("timerShareUrlLength");
    const copyButton = document.getElementById("copyTimerShareUrl");
    const selectedRows = Array.from(
      document.querySelectorAll("#timerShareCreateList input[data-share-create-index]")
    )
      .filter(checkbox => checkbox.checked)
      .map(checkbox => shareCandidates[Number(checkbox.dataset.shareCreateIndex)]?.row)
      .filter(Boolean);

    if (selectedRows.length === 0) {
      description.textContent = "共有するタイマーを選択してください。";
      qr.replaceChildren();
      qrError.hidden = true;
      urlInput.value = "";
      urlLength.textContent = "0文字";
      copyButton.disabled = true;
      return;
    }

    const url = new URL(window.location.href);
    url.searchParams.set("s", encodePayload(selectedRows));
    description.textContent = `${selectedRows.length}件のタイマーを共有します。`;
    urlInput.value = url.href;
    urlLength.textContent = `${url.href.length}文字`;
    copyButton.disabled = false;
    drawQr(url.href);
  }

  function renderCreateList() {
    const list = document.getElementById("timerShareCreateList");
    list.replaceChildren();
    const now = Date.now();

    shareCandidates.forEach((candidate, index) => {
      const item = document.createElement("li");
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.className = "timer-share-select";
      checkbox.checked = true;
      checkbox.dataset.shareCreateIndex = String(index);
      checkbox.addEventListener("change", updateCreateShareOutput);
      const content = document.createElement("div");
      const label = document.createElement("strong");
      label.textContent = candidate.labelType === "text" ? `【${candidate.labelText}】` : candidate.labelText;
      checkbox.setAttribute("aria-label", `${label.textContent}を共有`);
      const detail = document.createElement("small");
      detail.textContent = `${new Date(candidate.target).toLocaleTimeString()}${candidate.repeat ? ` ・繰り返し ${formatTime(candidate.interval)}` : ` ・残り ${formatTime(Math.max(0, Math.floor((candidate.target - now) / 1000)))}`}`;
      content.append(label, detail);
      item.append(checkbox, content);
      list.appendChild(item);
    });
  }

  function createShare() {
    shareCandidates = getActiveShareItems();
    const description = document.getElementById("timerShareDescription");
    const error = document.getElementById("timerShareError");
    const list = document.getElementById("timerShareCreateList");
    const qrError = document.getElementById("timerShareQrError");
    const copyButton = document.getElementById("copyTimerShareUrl");
    const urlLength = document.getElementById("timerShareUrlLength");
    error.hidden = true;
    qrError.hidden = true;
    document.getElementById("timerShareTitle").textContent = "タイマー共有";
    if (shareCandidates.length === 0) {
      list.replaceChildren();
      description.textContent = "共有できるタイマーがありません。";
      document.getElementById("timerShareQr").replaceChildren();
      document.getElementById("timerShareUrl").value = "";
      urlLength.textContent = "";
      copyButton.disabled = true;
      error.textContent = "終了していないタイマーを追加してから共有してください。";
      error.hidden = false;
      showDialog("create");
      return;
    }
    renderCreateList();
    updateCreateShareOutput();
    showDialog("create");
  }

  function renderImportPreview() {
    const list = document.getElementById("timerSharePreview");
    list.replaceChildren();
    const now = Date.now();

    pendingRows.forEach((row, index) => {
      const resolved = resolveRow(row, now);
      const item = document.createElement("li");
      if (!resolved) item.classList.add("is-expired");
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.className = "timer-share-select";
      checkbox.checked = Boolean(resolved);
      checkbox.disabled = !resolved;
      checkbox.dataset.shareRowIndex = String(index);
      checkbox.addEventListener("change", updateImportSelectionSummary);
      const content = document.createElement("div");
      const label = document.createElement("strong");
      label.textContent = row.labelType === "text" ? `【${row.labelText}】` : row.labelText;
      checkbox.setAttribute("aria-label", `${label.textContent}を追加`);
      const detail = document.createElement("small");
      detail.textContent = resolved
        ? `${new Date(resolved.target).toLocaleTimeString()}${resolved.repeat ? ` ・繰り返し ${formatTime(resolved.interval)}` : ` ・残り ${formatTime(Math.max(0, Math.floor((resolved.target - now) / 1000)))}`}`
        : "終了済みのため追加しません";
      content.append(label, detail);
      item.append(checkbox, content);
      list.appendChild(item);
    });

    updateImportSelectionSummary();
    document.getElementById("timerShareTitle").textContent = "共有タイマーの確認";
    document.getElementById("timerShareDescription").textContent = "内容を確認して追加してください。";
  }

  function updateImportSelectionSummary() {
    if (!pendingRows) return;
    const checkboxes = Array.from(document.querySelectorAll("#timerSharePreview input[data-share-row-index]"));
    const selected = checkboxes.filter(checkbox => checkbox.checked &&
      resolveRow(pendingRows[Number(checkbox.dataset.shareRowIndex)]));
    const expired = pendingRows.filter(row => !resolveRow(row)).length;
    const note = document.getElementById("timerShareImportNote");
    note.textContent = expired > 0
      ? `${selected.length}件を追加します。終了済みの単発タイマー${expired}件は選択できません。`
      : `${selected.length}件を追加します。チェックを外したタイマーは追加しません。`;
    document.getElementById("acceptTimerImport").disabled = selected.length === 0;
  }

  function removeShareParam() {
    const url = new URL(window.location.href);
    url.searchParams.delete("s");
    history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  }

  function importSharedTimers() {
    if (!pendingRows) return;
    const selectedRows = Array.from(document.querySelectorAll("#timerSharePreview input[data-share-row-index]"))
      .filter(checkbox => checkbox.checked)
      .map(checkbox => pendingRows[Number(checkbox.dataset.shareRowIndex)])
      .filter(Boolean);
    const rows = selectedRows.map(row => resolveRow(row)).filter(Boolean);
    if (rows.length === 0) {
      renderImportPreview();
      return;
    }
    rows.forEach(row => {
      timers.push({
        id: ++timerId,
        labelType: row.labelType,
        labelText: row.labelText,
        target: row.target,
        interval: null,
        endGraceUntil: null,
        completed: false,
        repeat: row.repeat,
        repeatIntervalSeconds: row.repeat ? row.interval : null
      });
    });
    saveTimers();
    renderTimers();
    pendingRows = null;
    removeShareParam();
    dialog.close();
  }

  async function copyShareUrl() {
    const input = document.getElementById("timerShareUrl");
    const button = document.getElementById("copyTimerShareUrl");
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(input.value);
      else {
        input.select();
        if (!document.execCommand("copy")) throw new Error("copy failed");
      }
      button.textContent = "コピーしました";
    } catch (error) {
      input.focus();
      input.select();
      button.textContent = "URLを選択しました";
    }
    setTimeout(() => { button.textContent = "URLをコピー"; }, 1600);
  }

  shareButton.addEventListener("click", createShare);
  document.getElementById("closeTimerShareDialog").addEventListener("click", () => dialog.close());
  document.getElementById("cancelTimerImport").addEventListener("click", () => dialog.close());
  document.getElementById("acceptTimerImport").addEventListener("click", importSharedTimers);
  document.getElementById("copyTimerShareUrl").addEventListener("click", copyShareUrl);
  dialog.addEventListener("click", event => {
    if (event.target === dialog) dialog.close();
  });

  const token = new URL(window.location.href).searchParams.get("s");
  if (!token) return;
  try {
    pendingRows = decodePayload(token);
    if (pendingRows.length === 0) throw new Error("共有するタイマーがありません。");
    renderImportPreview();
    showDialog("import");
  } catch (error) {
    document.getElementById("timerShareTitle").textContent = "共有URLを読み込めません";
    document.getElementById("timerShareDescription").textContent = "URLの共有データが正しいか確認してください。";
    document.getElementById("timerShareError").textContent = error.message || "共有データが正しくありません。";
    document.getElementById("timerShareError").hidden = false;
    showDialog("import");
  }
})();
