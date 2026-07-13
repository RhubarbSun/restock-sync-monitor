const listElement = document.getElementById("list");
const historyListElement = document.getElementById("history-list");
const errorElement = document.getElementById("error");
const appTitleElement = document.getElementById("app-title");
const statusSummaryElement = document.getElementById("status-summary");
const nextCheckAtElement = document.getElementById("next-check-at");
const lastCheckAtElement = document.getElementById("last-check-at");
const lastResultElement = document.getElementById("last-result");
const availabilityLinksElement = document.getElementById("availability-links");
const statusMessageElement = document.getElementById("status-message");
const runCheckNowElement = document.getElementById("run-check-now");
const debugSectionElement = document.getElementById("debug-section");
const testModeToggleElement = document.getElementById("test-mode-toggle");
const testModeTextElement = document.getElementById("test-mode-text");
const monitoredSectionElement = document.getElementById("monitored-section");
const monitoredSectionToggleElement = document.getElementById("monitored-section-toggle");
const monitoredSectionTitleElement = document.getElementById("monitored-section-title");
const monitoredSectionSubtitleElement = document.getElementById("monitored-section-subtitle");
const historySectionElement = document.getElementById("history-section");
const historySectionToggleElement = document.getElementById("history-section-toggle");
const historySectionTitleElement = document.getElementById("history-section-title");
const historySectionSubtitleElement = document.getElementById("history-section-subtitle");

let titleClickCount = 0;
let titleClickTimer = null;
let statusRefreshTimer = null;

initializePopup();

async function initializePopup() {
    try {
        await renderStatus();
        await renderTestMode();
    } catch (error) {
        showError(error.message || "插件状态读取失败。");
    }

    await renderList();
    await renderHistoryList();
    initializeSectionToggles();
    startStatusAutoRefresh();

    chrome.storage.onChanged.addListener((changes, areaName) => {
        if (areaName === "sync" && changes.monitoredProducts) {
            renderList();
            renderHistoryList();
            renderStatus().catch((error) => {
                showError(error.message || "插件状态读取失败。");
            });
        }

        if (areaName === "sync" && changes.historyItems) {
            renderHistoryList();
            renderStatus().catch((error) => {
                showError(error.message || "插件状态读取失败。");
            });
        }

        if (areaName === "sync" && changes.testModeEnabled) {
            renderTestMode().catch((error) => {
                showError(error.message || "Test Mode の読み込みに失敗しました。");
            });
        }

        if (areaName === "local" && changes.monitorStatus) {
            renderStatus().catch((error) => {
                showError(error.message || "插件状态读取失败。");
            });
        }
    });

    appTitleElement.addEventListener("click", () => {
        titleClickCount += 1;
        clearTimeout(titleClickTimer);
        titleClickTimer = setTimeout(() => {
            titleClickCount = 0;
        }, 1200);

        if (titleClickCount >= 5) {
            titleClickCount = 0;
            debugSectionElement.classList.toggle("visible");
        }
    });

    runCheckNowElement.addEventListener("click", async () => {
        clearError();
        runCheckNowElement.disabled = true;

        try {
            await runCheckNow();
            await renderStatus();
            await renderList();
            await renderHistoryList();
        } catch (error) {
            showError(error.message || "立即检测失败。");
        } finally {
            runCheckNowElement.disabled = false;
        }
    });

    testModeToggleElement.addEventListener("click", async () => {
        clearError();
        testModeToggleElement.disabled = true;

        try {
            const currentState = await loadTestMode();
            await setTestMode(!currentState);
            await renderTestMode();
            await renderStatus();
            await renderList();
            await renderHistoryList();
        } catch (error) {
            showError(error.message || "Test Mode の更新に失敗しました。");
        } finally {
            testModeToggleElement.disabled = false;
        }
    });
}

function initializeSectionToggles() {
    monitoredSectionToggleElement.addEventListener("click", () => {
        toggleSection(monitoredSectionElement, monitoredSectionToggleElement, monitoredSectionSubtitleElement);
    });

    historySectionToggleElement.addEventListener("click", () => {
        toggleSection(historySectionElement, historySectionToggleElement, historySectionSubtitleElement);
    });

    syncSectionSubtitle(monitoredSectionElement, monitoredSectionToggleElement, monitoredSectionSubtitleElement);
    syncSectionSubtitle(historySectionElement, historySectionToggleElement, historySectionSubtitleElement);
}

function toggleSection(sectionElement, toggleElement, subtitleElement) {
    sectionElement.classList.toggle("collapsed");
    syncSectionSubtitle(sectionElement, toggleElement, subtitleElement);
}

function syncSectionSubtitle(sectionElement, toggleElement, subtitleElement) {
    const expanded = !sectionElement.classList.contains("collapsed");
    toggleElement.setAttribute("aria-expanded", String(expanded));
    subtitleElement.textContent = expanded ? "点击收起" : "点击展开";
}

async function renderList() {
    clearError();

    let items;
    try {
        items = await loadMonitoredItems();
    } catch (error) {
        showError(error.message || "監視データの読み込みに失敗しました。");
        listElement.innerHTML = '<div class="empty">データを読み込めませんでした。</div>';
        return;
    }

    if (items.length === 0) {
        monitoredSectionTitleElement.textContent = "当前关注列表";
        monitoredSectionSubtitleElement.textContent = monitoredSectionElement.classList.contains("collapsed") ? "点击展开" : "点击收起";
        listElement.innerHTML = '<div class="empty">現在監視中の SKU はありません。</div>';
        return;
    }

    monitoredSectionTitleElement.textContent = `当前关注列表 (${items.length})`;
    monitoredSectionSubtitleElement.textContent = monitoredSectionElement.classList.contains("collapsed") ? "点击展开" : "点击收起";
    listElement.innerHTML = "";

    for (const item of items) {
        const card = document.createElement("div");
        card.className = "card";

        const title = document.createElement("p");
        title.className = "card-title";
        title.textContent = item.productName || "监控商品";

        const size = document.createElement("p");
        size.className = "meta";
        size.textContent = `サイズ: ${item.sizeName || "-"}`;

        const sku = document.createElement("p");
        sku.className = "meta";
        sku.textContent = `SKU: ${item.sku}`;

        const productId = document.createElement("p");
        productId.className = "meta";
        productId.textContent = `Product ID: ${item.productId}`;

        const addedAt = document.createElement("p");
        addedAt.className = "meta";
        addedAt.textContent = `追加日時: ${formatDate(item.addedAt)}`;

        const actions = document.createElement("div");
        actions.className = "actions";

        const openButton = document.createElement("button");
        openButton.className = "open";
        openButton.textContent = "商品ページを開く";
        openButton.addEventListener("click", () => {
            chrome.tabs.create({ url: item.productUrl, active: true });
        });

        const removeButton = document.createElement("button");
        removeButton.className = "remove";
        removeButton.textContent = "削除";
        removeButton.addEventListener("click", async () => {
            removeButton.disabled = true;
            clearError();

            try {
                await removeMonitoredItem(makeMonitorKey(item));
                await renderList();
            } catch (error) {
                removeButton.disabled = false;
                showError(error.message || "削除に失敗しました。");
            }
        });

        actions.appendChild(openButton);
        actions.appendChild(removeButton);

        card.appendChild(title);
        card.appendChild(size);
        card.appendChild(sku);
        card.appendChild(productId);
        card.appendChild(addedAt);
        card.appendChild(actions);
        listElement.appendChild(card);
    }
}

async function renderHistoryList() {
    clearError();

    let items;
    try {
        items = await loadHistoryItems();
    } catch (error) {
        showError(error.message || "历史数据读取失败。");
        historyListElement.innerHTML = '<div class="empty">历史记录读取失败。</div>';
        return;
    }

    if (items.length === 0) {
        historySectionTitleElement.textContent = "已上架历史";
        historySectionSubtitleElement.textContent = historySectionElement.classList.contains("collapsed") ? "点击展开" : "点击收起";
        historyListElement.innerHTML = '<div class="empty">还没有历史上架记录。</div>';
        return;
    }

    historySectionTitleElement.textContent = `已上架历史 (${items.length})`;
    historySectionSubtitleElement.textContent = historySectionElement.classList.contains("collapsed") ? "点击展开" : "点击收起";
    historyListElement.innerHTML = "";

    for (const item of items) {
        const card = document.createElement("div");
        card.className = "card";

        const title = document.createElement("p");
        title.className = "card-title";
        title.textContent = item.productName || "历史商品";

        const size = document.createElement("p");
        size.className = "meta";
        size.textContent = `尺码: ${item.sizeName || "-"}`;

        const sku = document.createElement("p");
        sku.className = "meta";
        sku.textContent = `SKU: ${item.sku}`;

        const productId = document.createElement("p");
        productId.className = "meta";
        productId.textContent = `Product ID: ${item.productId}`;

        const detectedAt = document.createElement("p");
        detectedAt.className = "meta";
        detectedAt.textContent = `上架时间: ${formatDate(item.detectedAt)}`;

        const actions = document.createElement("div");
        actions.className = "actions";

        const openButton = document.createElement("button");
        openButton.className = "open";
        openButton.textContent = "商品ページを開く";
        openButton.addEventListener("click", () => {
            chrome.tabs.create({ url: item.productUrl, active: true });
        });

        actions.appendChild(openButton);
        card.appendChild(title);
        card.appendChild(size);
        card.appendChild(sku);
        card.appendChild(productId);
        card.appendChild(detectedAt);
        card.appendChild(actions);
        historyListElement.appendChild(card);
    }
}

async function loadMonitoredItems() {
    const response = await sendRuntimeMessage({ type: "get-monitored-items" });
    return response?.ok && Array.isArray(response.items) ? response.items : [];
}

async function loadMonitorStatus() {
    const response = await sendRuntimeMessage({ type: "get-monitor-status" });
    if (!response?.ok) {
        throw new Error(response?.error || "监控状态读取失败");
    }

    return response.status;
}

async function loadHistoryItems() {
    const response = await sendRuntimeMessage({ type: "get-history-items" });
    if (!response?.ok) {
        throw new Error(response?.error || "历史数据读取失败");
    }

    return Array.isArray(response.items) ? response.items : [];
}

async function runCheckNow() {
    const response = await sendRuntimeMessage({ type: "run-check-now" });
    if (!response?.ok) {
        throw new Error(response?.error || "立即检测失败");
    }

    return response.status;
}

async function removeMonitoredItem(key) {
    const response = await sendRuntimeMessage({ type: "remove-monitor-item", key });
    if (!response?.ok) {
        throw new Error(response?.error || "削除に失敗しました");
    }
}

async function loadTestMode() {
    const response = await sendRuntimeMessage({ type: "get-test-mode" });
    if (!response?.ok) {
        throw new Error(response?.error || "Test Mode の取得に失敗しました");
    }

    return Boolean(response.enabled);
}

async function setTestMode(enabled) {
    const response = await sendRuntimeMessage({ type: "set-test-mode", enabled });
    if (!response?.ok) {
        throw new Error(response?.error || "Test Mode の更新に失敗しました");
    }

    return Boolean(response.enabled);
}

async function renderTestMode() {
    const enabled = await loadTestMode();

    testModeToggleElement.textContent = enabled ? "ON" : "OFF";
    testModeToggleElement.classList.toggle("on", enabled);
    testModeTextElement.textContent = enabled
        ? "ON の間は通知テスト時に監視項目を削除しません。"
        : "通知テスト用のモードです。ON にすると即座に検知を試します。";
}

async function renderStatus() {
    const status = await loadMonitorStatus();

    statusSummaryElement.textContent = getStatusSummary(status);
    nextCheckAtElement.textContent = status.alarmActive ? formatDate(status.nextCheckAt) : "已停止";
    lastCheckAtElement.textContent = status.lastCheckFinishedAt
        ? formatDate(status.lastCheckFinishedAt)
        : formatDate(status.lastCheckAt);
    lastResultElement.textContent = getResultLabel(status.lastResult);
    renderAvailabilityRequests(status.recentAvailabilityRequests);
    statusMessageElement.textContent = status.lastMessage || "-";
}

function getStatusSummary(status) {
    if (status.isChecking) {
        return `检测中 · ${status.monitoredCount} 项`;
    }

    if (!status.alarmActive || status.monitoredCount === 0) {
        return "未运行";
    }

    return `运行中 · ${status.monitoredCount} 项`;
}

function getResultLabel(result) {
    switch (result) {
        case "checking":
            return "检测中";
        case "no_items":
            return "无监控项";
        case "no_stock":
            return "未命中库存";
        case "partial_error":
            return "部分请求失败";
        case "notified":
            return "已发送通知";
        case "idle":
            return "待机中";
        default:
            return result || "-";
    }
}

function renderAvailabilityRequests(requests) {
    const items = Array.isArray(requests) ? requests : [];

    if (items.length === 0) {
        availabilityLinksElement.innerHTML = '<div class="status-link-item">-</div>';
        return;
    }

    availabilityLinksElement.innerHTML = "";

    for (const item of items) {
        const wrapper = document.createElement("div");
        wrapper.className = "status-link-item";

        const head = document.createElement("div");
        head.className = "status-link-head";
        head.innerHTML = `<span>Product ID: ${escapeHtml(item.productId || "-")}</span><span>${escapeHtml(formatDate(item.checkedAt))}</span>`;

        const link = document.createElement("a");
        link.className = "status-link";
        link.href = item.url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.textContent = item.url;

        const actions = document.createElement("div");
        actions.className = "status-link-actions";

        const openButton = document.createElement("button");
        openButton.type = "button";
        openButton.className = "status-link-button";
        openButton.textContent = "打开";
        openButton.addEventListener("click", () => {
            chrome.tabs.create({ url: item.url, active: true });
        });

        const copyButton = document.createElement("button");
        copyButton.type = "button";
        copyButton.className = "status-link-button";
        copyButton.textContent = "复制";
        copyButton.addEventListener("click", async () => {
            try {
                await navigator.clipboard.writeText(item.url);
                copyButton.textContent = "已复制";
                setTimeout(() => {
                    copyButton.textContent = "复制";
                }, 1200);
            } catch (error) {
                showError("复制链接失败。");
            }
        });

        actions.appendChild(openButton);
        actions.appendChild(copyButton);
        wrapper.appendChild(head);
        wrapper.appendChild(link);
        wrapper.appendChild(actions);
        availabilityLinksElement.appendChild(wrapper);
    }
}

function makeMonitorKey(item) {
    return `${item.productId}:${item.sku}`;
}

function formatDate(value) {
    if (!value) {
        return "-";
    }

    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
        return value;
    }

    return new Intl.DateTimeFormat("ja-JP", {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit"
    }).format(date);
}

function startStatusAutoRefresh() {
    clearInterval(statusRefreshTimer);
    statusRefreshTimer = setInterval(() => {
        renderStatus().catch((error) => {
            showError(error.message || "插件状态读取失败。");
        });
    }, 1000);
}

function showError(message) {
    errorElement.innerHTML = `<div class="error">${escapeHtml(message)}</div>`;
}

function clearError() {
    errorElement.innerHTML = "";
}

function escapeHtml(value) {
    return String(value)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/\"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function sendRuntimeMessage(message) {
    return new Promise((resolve, reject) => {
        chrome.runtime.sendMessage(message, (response) => {
            if (chrome.runtime.lastError) {
                reject(new Error(chrome.runtime.lastError.message));
                return;
            }

            resolve(response);
        });
    });
}
