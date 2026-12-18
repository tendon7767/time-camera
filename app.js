const elements = {
  video: document.querySelector("#camera"),
  placeholder: document.querySelector("#cameraPlaceholder"),
  canvas: document.querySelector("#photoCanvas"),
  address: document.querySelector("#address"),
  serial: document.querySelector("#serial"),
  previewAddress: document.querySelector("#previewAddress"),
  previewSerial: document.querySelector("#previewSerial"),
  locationStatus: document.querySelector("#locationStatus"),
  message: document.querySelector("#message"),
  onlineBadge: document.querySelector("#onlineBadge"),
  startCamera: document.querySelector("#startCameraButton"),
  locate: document.querySelector("#locateButton"),
  resetSerial: document.querySelector("#resetSerialButton"),
  capture: document.querySelector("#captureButton"),
};

const state = {
  stream: null,
  busy: false,
};

const savedAddress = localStorage.getItem("stamp-address");
const savedSerial = localStorage.getItem("stamp-serial");
elements.address.value = savedAddress || "";
elements.serial.value = savedSerial || "001";

function updatePreview() {
  const address = elements.address.value.trim();
  const serial = elements.serial.value.trim();
  elements.previewAddress.textContent = address || "尚未取得地址";
  elements.previewSerial.textContent = `流水號：${serial || "未設定"}`;
  localStorage.setItem("stamp-address", address);
  localStorage.setItem("stamp-serial", serial);
}

function updateConnectionStatus() {
  const online = navigator.onLine;
  elements.onlineBadge.textContent = online ? "已連線" : "離線";
  elements.onlineBadge.classList.toggle("online", online);
}

function setMessage(text, isError = false) {
  elements.message.textContent = text;
  elements.message.style.color = isError ? "#fca5a5" : "#93c5fd";
}

async function startCamera() {
  if (!navigator.mediaDevices?.getUserMedia) {
    setMessage("此瀏覽器不支援相機，請使用 Safari 或 Chrome。", true);
    return;
  }

  elements.startCamera.disabled = true;
  elements.startCamera.textContent = "正在開啟相機…";

  try {
    if (state.stream) {
      state.stream.getTracks().forEach((track) => track.stop());
    }

    state.stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: { ideal: "environment" },
        width: { ideal: 2560 },
        height: { ideal: 1920 },
      },
    });
    elements.video.srcObject = state.stream;
    await elements.video.play();
    elements.placeholder.classList.add("hidden");
    elements.capture.disabled = false;
    elements.startCamera.textContent = "重新開啟相機";
    setMessage("相機已準備好");
  } catch (error) {
    console.error(error);
    setMessage("無法開啟相機，請確認已允許相機權限。", true);
    elements.startCamera.textContent = "再次嘗試開啟相機";
  } finally {
    elements.startCamera.disabled = false;
  }
}

function formatAddress(data) {
  const address = data.address || {};
  const parts = [
    address.country,
    address.state || address.province,
    address.city || address.town || address.county,
    address.suburb || address.city_district || address.village,
    address.road,
    address.house_number,
  ].filter(Boolean);

  return [...new Set(parts)].join("") || data.display_name || "";
}

async function reverseGeocode(latitude, longitude) {
  const url = new URL("https://nominatim.openstreetmap.org/reverse");
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("lat", latitude);
  url.searchParams.set("lon", longitude);
  url.searchParams.set("zoom", "18");
  url.searchParams.set("addressdetails", "1");
  url.searchParams.set("accept-language", "zh-TW");

  const response = await fetch(url, {
    headers: { Accept: "application/json" },
  });
  if (!response.ok) throw new Error("Address lookup failed");
  return formatAddress(await response.json());
}

function locate() {
  if (!navigator.geolocation) {
    elements.locationStatus.textContent = "此瀏覽器不支援 GPS，請手動輸入地址。";
    return;
  }

  elements.locate.disabled = true;
  elements.locate.textContent = "定位中";
  elements.locationStatus.textContent = "正在取得 GPS 位置…";

  navigator.geolocation.getCurrentPosition(
    async (position) => {
      const { latitude, longitude, accuracy } = position.coords;
      elements.locationStatus.textContent = `GPS 已取得（精度約 ±${Math.round(accuracy)} 公尺），正在查詢地址…`;

      try {
        const address = await reverseGeocode(latitude, longitude);
        if (address) {
          elements.address.value = address;
          updatePreview();
          elements.locationStatus.textContent = `定位完成，精度約 ±${Math.round(accuracy)} 公尺；地址可手動修改。`;
        } else {
          throw new Error("Empty address");
        }
      } catch (error) {
        console.error(error);
        elements.locationStatus.textContent = `已取得 GPS，但地址查詢失敗。請手動輸入地址。（${latitude.toFixed(6)}, ${longitude.toFixed(6)}）`;
      } finally {
        elements.locate.disabled = false;
        elements.locate.textContent = "定位";
      }
    },
    (error) => {
      console.error(error);
      elements.locationStatus.textContent = "無法取得位置，請允許定位權限或手動輸入地址。";
      elements.locate.disabled = false;
      elements.locate.textContent = "定位";
    },
    {
      enableHighAccuracy: true,
      timeout: 15000,
      maximumAge: 30000,
    },
  );
}

function incrementSerial(value) {
  const match = value.match(/^(.*?)(\d+)$/);
  if (!match) return value ? `${value}-1` : "001";

  const [, prefix, number] = match;
  const nextNumber = String(Number.parseInt(number, 10) + 1).padStart(number.length, "0");
  return `${prefix}${nextNumber}`;
}

function wrapText(context, text, maxWidth) {
  const lines = [];
  let line = "";

  for (const character of text) {
    const candidate = line + character;
    if (line && context.measureText(candidate).width > maxWidth) {
      lines.push(line);
      line = character;
    } else {
      line = candidate;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function safeFileName(value) {
  return value.replace(/[\\/:*?"<>|\s]+/g, "-").replace(/^-+|-+$/g, "") || "photo";
}

const album = document.querySelector("#album");
const viewer = document.querySelector("#viewer");
const photo = document.querySelector("#savedPhoto");
const download = document.querySelector("#downloadPhoto");
const share = document.querySelector("#sharePhoto");
const older = document.querySelector("#older");
const newer = document.querySelector("#newer");
const albumStatus = document.querySelector("#albumStatus");
let selectedId;
let unsaved = null;
let viewVersion = 0;

function photoTransaction(mode, operation) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("time-camera-photos", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("photos", { autoIncrement: true });
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      try {
        const tx = db.transaction("photos", mode);
        tx.onabort = () => reject(tx.error);
        const request = operation(tx.objectStore("photos"));
        tx.oncomplete = () => resolve(request.result);
      } catch (error) {
        reject(error);
      } finally {
        db.close();
      }
    };
  });
}

async function showPhoto(direction = "prev", range = null) {
  const version = ++viewVersion;
  try {
    const cursor = unsaved ? null : await photoTransaction("readonly", store => store.openCursor(range, direction));
    if (version !== viewVersion) return;
    const record = unsaved || cursor?.value;
    if (!record) {
      albumStatus.textContent = range ? "已到最後一張" : "尚無照片";
      return;
    }
    selectedId = cursor?.key;
    if (photo.src) URL.revokeObjectURL(photo.src);
    photo.src = download.href = URL.createObjectURL(record.blob);
    download.download = "地址相機-" + safeFileName(record.serial) + "-" + (selectedId ?? "未存") + ".jpg";
    const file = new File([record.blob], download.download, { type: "image/jpeg" });
    share.hidden = !navigator.canShare?.({ files: [file] });
    share.onclick = async () => {
      try {
        await navigator.share({ files: [file] });
      } catch (error) {
        if (error.name !== "AbortError") albumStatus.textContent = "分享失敗，請用下載另存。";
      }
    };
    older.disabled = newer.disabled = Boolean(unsaved);
    albumStatus.textContent = unsaved ? "尚未存入本機，請在下一次拍照前下載這張照片。" : "流水號：" + record.serial;
    viewer.hidden = false;
  } catch (error) {
    albumStatus.textContent = "無法讀取本機照片，請檢查瀏覽器儲存設定。";
  }
}

album.ontoggle = () => {
  if (album.open) showPhoto();
};
older.onclick = () => showPhoto("prev", IDBKeyRange.upperBound(selectedId, true));
newer.onclick = () => showPhoto("next", IDBKeyRange.lowerBound(selectedId, true));

async function capturePhoto() {
  const address = elements.address.value.trim();
  const serial = elements.serial.value.trim();

  if (!address) {
    setMessage("請先取得或輸入地址。", true);
    elements.address.focus();
    return;
  }
  if (!serial) {
    setMessage("請輸入流水號。", true);
    elements.serial.focus();
    return;
  }
  if (!elements.video.videoWidth || state.busy) return;

  state.busy = true;
  elements.serial.disabled = elements.resetSerial.disabled = true;
  elements.capture.disabled = true;
  setMessage("正在製作照片…");

  try {
    const canvas = elements.canvas;
    const context = canvas.getContext("2d");
    canvas.width = elements.video.videoWidth;
    canvas.height = elements.video.videoHeight;
    context.drawImage(elements.video, 0, 0, canvas.width, canvas.height);

    const padding = Math.max(28, Math.round(canvas.width * 0.035));
    const fontSize = Math.max(28, Math.round(canvas.width * 0.036));
    const lineHeight = Math.round(fontSize * 1.42);
    context.font = `700 ${fontSize}px -apple-system, BlinkMacSystemFont, "Noto Sans TC", sans-serif`;
    const addressLines = wrapText(context, address, canvas.width - padding * 2);
    const lines = [...addressLines, `流水號：${serial}`];
    const boxHeight = padding * 1.35 + lines.length * lineHeight;

    context.fillStyle = "rgba(0, 0, 0, 0.72)";
    context.fillRect(0, canvas.height - boxHeight, canvas.width, boxHeight);
    context.fillStyle = "#ffffff";
    context.textBaseline = "top";

    lines.forEach((line, index) => {
      context.fillText(line, padding, canvas.height - boxHeight + padding * 0.65 + index * lineHeight);
    });

    const blob = await new Promise((resolve, reject) => {
      canvas.toBlob((result) => (result ? resolve(result) : reject(new Error("JPEG encoding failed"))), "image/jpeg", 0.94);
    });

    try {
      await photoTransaction("readwrite", store => store.add({ blob, serial }));
    } catch (error) {
      unsaved = { blob, serial };
      album.open = true;
      await showPhoto();
      setMessage("本機儲存失敗，請立即下載下方照片。流水號未變更。", true);
      return;
    }
    unsaved = null;
    if (album.open) showPhoto();
    elements.serial.value = incrementSerial(serial);
    updatePreview();
    setMessage(`${serial} 已存入本機照片，下一號：${elements.serial.value}`);
  } catch (error) {
    console.error(error);
    setMessage("照片製作失敗，請再試一次。", true);
  } finally {
    state.busy = false;
    elements.serial.disabled = elements.resetSerial.disabled = false;
    elements.capture.disabled = !state.stream;
  }
}

elements.address.addEventListener("input", updatePreview);
elements.serial.addEventListener("input", updatePreview);
elements.startCamera.addEventListener("click", startCamera);
elements.locate.addEventListener("click", locate);
elements.capture.addEventListener("click", capturePhoto);
elements.resetSerial.addEventListener("click", () => {
  elements.serial.value = "001";
  updatePreview();
  setMessage("流水號已重設為 001");
});
window.addEventListener("online", updateConnectionStatus);
window.addEventListener("offline", updateConnectionStatus);
window.addEventListener("beforeunload", () => {
  state.stream?.getTracks().forEach((track) => track.stop());
});

updatePreview();
updateConnectionStatus();
locate();

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("service-worker.js"));
}
