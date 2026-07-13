const STORE_ID = "11723";
const ALARM_NAME = "checkRestockStock";
const MONITORED_PRODUCTS_KEY = "monitoredProducts";
const HISTORY_ITEMS_KEY = "historyItems";
const NOTIFICATION_TARGETS_KEY = "notificationTargets";
const TEST_MODE_KEY = "testModeEnabled";
const MONITOR_STATUS_KEY = "monitorStatus";
const ALARM_PERIOD_MINUTES = 1;
const MAX_HISTORY_ITEMS = 60;
const SYNC_STORAGE_KEYS = [MONITORED_PRODUCTS_KEY, HISTORY_ITEMS_KEY, TEST_MODE_KEY];

let syncMigrationPromise = null;

chrome.runtime.onInstalled.addListener(async (details) => {
    await ensureSyncDataMigrated();
    const monitoredItems = await loadMonitoredItems();
    logInfo("扩展已安装或更新", {
        reason: details.reason,
        monitoredCount: monitoredItems.length
    });
    await updateAlarmState(monitoredItems);
    await saveMonitorStatus({
        monitoredCount: monitoredItems.length,
        lastMessage: details.reason === "update"
            ? `扩展已更新，已保留 ${monitoredItems.length} 个监控项`
            : `扩展已安装，当前有 ${monitoredItems.length} 个监控项`
    });
    await checkStock("onInstalled");
});

chrome.runtime.onStartup.addListener(async () => {
    await ensureSyncDataMigrated();
    const monitoredItems = await loadMonitoredItems();
    logInfo("浏览器启动，准备恢复监控", { monitoredCount: monitoredItems.length });
    await updateAlarmState(monitoredItems);
    await saveMonitorStatus({
        monitoredCount: monitoredItems.length,
        lastMessage: monitoredItems.length > 0
            ? `浏览器已启动，恢复 ${monitoredItems.length} 个监控项`
            : "浏览器已启动，当前没有监控项"
    });
});

chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === ALARM_NAME) {
        logInfo("定时任务触发库存检查", { alarmName: alarm.name });
        checkStock("alarm");
    }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type === "add-monitor-item") {
        addMonitorItem(message.item)
            .then((result) => sendResponse(result))
            .catch((error) => {
                console.error("添加监控商品失败:", error);
                sendResponse({ ok: false, error: error.message });
            });
        return true;
    }

    if (message?.type === "get-monitored-items") {
        loadMonitoredItems()
            .then((items) => sendResponse({ ok: true, items }))
            .catch((error) => {
                console.error("读取监控商品失败:", error);
                sendResponse({ ok: false, error: error.message });
            });
        return true;
    }

    if (message?.type === "remove-monitor-item") {
        removeMonitorItem(message.key)
            .then((result) => sendResponse(result))
            .catch((error) => {
                console.error("删除监控商品失败:", error);
                sendResponse({ ok: false, error: error.message });
            });
        return true;
    }

    if (message?.type === "get-history-items") {
        loadHistoryItems()
            .then((items) => sendResponse({ ok: true, items }))
            .catch((error) => {
                console.error("读取历史商品失败:", error);
                sendResponse({ ok: false, error: error.message });
            });
        return true;
    }

    if (message?.type === "get-test-mode") {
        loadTestMode()
            .then((enabled) => sendResponse({ ok: true, enabled }))
            .catch((error) => {
                console.error("读取测试模式失败:", error);
                sendResponse({ ok: false, error: error.message });
            });
        return true;
    }

    if (message?.type === "set-test-mode") {
        setTestMode(Boolean(message.enabled))
            .then((result) => sendResponse(result))
            .catch((error) => {
                console.error("更新测试模式失败:", error);
                sendResponse({ ok: false, error: error.message });
            });
        return true;
    }

    if (message?.type === "get-monitor-status") {
        getMonitorStatus()
            .then((status) => sendResponse({ ok: true, status }))
            .catch((error) => {
                console.error("读取监控状态失败:", error);
                sendResponse({ ok: false, error: error.message });
            });
        return true;
    }

    if (message?.type === "run-check-now") {
        checkStock("manual")
            .then(() => getMonitorStatus())
            .then((status) => sendResponse({ ok: true, status }))
            .catch((error) => {
                console.error("手动触发库存检查失败:", error);
                sendResponse({ ok: false, error: error.message });
            });
        return true;
    }

    return false;
});

chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === "sync" && changes[MONITORED_PRODUCTS_KEY]) {
        const nextItems = Array.isArray(changes[MONITORED_PRODUCTS_KEY].newValue)
            ? changes[MONITORED_PRODUCTS_KEY].newValue
            : [];
        logInfo("监控列表发生变化", { monitoredCount: nextItems.length });
        saveMonitorStatus({
            monitoredCount: nextItems.length,
            lastMessage: nextItems.length > 0
                ? `当前共有 ${nextItems.length} 个监控项`
                : "监控列表为空，已停止轮询"
        });
        updateAlarmState(nextItems);
    }
});

chrome.notifications.onClicked.addListener(async (notificationId) => {
    const notificationTargets = await loadNotificationTargets();
    const target = notificationTargets[notificationId];

    if (target?.url) {
        chrome.tabs.create({ url: target.url, active: true });
    }

    delete notificationTargets[notificationId];
    await chrome.storage.local.set({ [NOTIFICATION_TARGETS_KEY]: notificationTargets });
    chrome.notifications.clear(notificationId);
});

async function addMonitorItem(item) {
    const normalizedItem = normalizeMonitorItem(item);
    const monitoredItems = await loadMonitoredItems();
    const existingItem = monitoredItems.find((candidate) => makeMonitorKey(candidate) === makeMonitorKey(normalizedItem));

    if (existingItem) {
        logInfo("监控项已存在，跳过重复添加", { key: makeMonitorKey(existingItem) });
        return { ok: true, alreadyExists: true, item: existingItem };
    }

    const updatedItems = [...monitoredItems, normalizedItem];
    await saveMonitoredItems(updatedItems);
    await updateAlarmState(updatedItems);
    logInfo("已添加新的监控项", {
        key: makeMonitorKey(normalizedItem),
        productName: normalizedItem.productName,
        sizeName: normalizedItem.sizeName
    });
    await checkStock("add-monitor-item");

    return { ok: true, alreadyExists: false, item: normalizedItem };
}

async function removeMonitorItem(key) {
    if (!key) {
        throw new Error("缺少监控项 key");
    }

    const monitoredItems = await loadMonitoredItems();
    const updatedItems = monitoredItems.filter((item) => makeMonitorKey(item) !== key);

    await saveMonitoredItems(updatedItems);
    await updateAlarmState(updatedItems);
    logInfo("已删除监控项", { key, monitoredCount: updatedItems.length });

    return { ok: true };
}

async function checkStock(trigger = "unknown") {
    const monitoredItems = await loadMonitoredItems();
    const testModeEnabled = await loadTestMode();

    await saveMonitorStatus({
        isChecking: true,
        lastCheckAt: new Date().toISOString(),
        lastTriggeredBy: trigger,
        monitoredCount: monitoredItems.length,
        lastResult: "checking",
        lastMessage: `开始执行库存检查，来源：${trigger}`,
        lastError: "",
        recentAvailabilityRequests: []
    });

    logInfo("开始执行库存检查", {
        trigger,
        monitoredCount: monitoredItems.length,
        testModeEnabled
    });

    if (monitoredItems.length === 0) {
        logInfo("当前没有监控中的商品，跳过检查");
        await saveMonitorStatus({
            isChecking: false,
            lastCheckFinishedAt: new Date().toISOString(),
            lastResult: "no_items",
            lastMessage: "当前没有监控项，未执行库存请求"
        });
        await updateAlarmState(monitoredItems);
        return;
    }

    const availableItems = [];
    const groups = groupItemsByProduct(monitoredItems);
    let failedCount = 0;

    for (const [productId, items] of groups.entries()) {
        try {
            logInfo("开始检查商品库存", {
                productId,
                skuCount: items.length,
                skus: items.map((item) => item.sku)
            });
            const skusAvailability = await fetchAvailability(productId);
            applyTestMode(skusAvailability, items, testModeEnabled);
            const availableMap = new Map(
                skusAvailability
                    .filter((skuData) => skuData.availability !== "out_of_stock")
                    .map((skuData) => [String(skuData.sku), skuData])
            );

            logSkuComparison(productId, items, skusAvailability, availableMap);

            for (const item of items) {
                if (availableMap.has(item.sku)) {
                    availableItems.push(item);
                }
            }

            logInfo("商品库存检查完成", {
                productId,
                matchedAvailableCount: items.filter((item) => availableMap.has(item.sku)).length
            });
        } catch (error) {
            failedCount += 1;
            logError(`检测商品 ${productId} 库存失败`, error);
        }
    }

    if (availableItems.length === 0) {
        logInfo("本轮检查未命中有货 SKU", {
            productCount: groups.size,
            failedCount
        });
        await saveMonitorStatus({
            isChecking: false,
            lastCheckFinishedAt: new Date().toISOString(),
            lastResult: failedCount > 0 ? "partial_error" : "no_stock",
            lastAvailableCount: 0,
            lastMessage: failedCount > 0
                ? `检查完成，${failedCount} 个商品请求失败，其余未命中库存`
                : "检查完成，暂未命中库存"
        });
        return;
    }

    logInfo("检测到库存，准备发送通知", {
        availableCount: availableItems.length,
        testModeEnabled,
        items: availableItems.map((item) => ({
            productId: item.productId,
            sku: item.sku,
            sizeName: item.sizeName
        }))
    });

    if (!testModeEnabled) {
        const availableKeys = new Set(availableItems.map((item) => makeMonitorKey(item)));
        const remainingItems = monitoredItems.filter((item) => !availableKeys.has(makeMonitorKey(item)));

        await appendHistoryItems(availableItems);
        await saveMonitoredItems(remainingItems);
        await updateAlarmState(remainingItems);
        logInfo("生产模式下已转入历史并移除命中的监控项", {
            removedCount: availableItems.length,
            remainingCount: remainingItems.length
        });
    } else {
        logInfo("Test Mode 已开启，本次通知后保留监控项", {
            preservedCount: monitoredItems.length
        });
    }

    for (const item of availableItems) {
        await sendNotification(item);
    }

    await saveMonitorStatus({
        isChecking: false,
        lastCheckFinishedAt: new Date().toISOString(),
        lastResult: "notified",
        lastAvailableCount: availableItems.length,
        lastMessage: testModeEnabled
            ? `已发送 ${availableItems.length} 条测试通知，监控项已保留`
            : `已发送 ${availableItems.length} 条通知，并已将命中商品移入历史`
    });
}

async function fetchAvailability(productId) {
    const apiUrl = `https://www.zara.com/itxrest/1/catalog/store/${STORE_ID}/product/id/${productId}/availability`;
    const requestUrl = `${apiUrl}?timestamp=${Date.now()}`;

    await rememberAvailabilityRequest(productId, requestUrl);

    logInfo("准备请求库存接口", {
        productId,
        url: requestUrl
    });

    const response = await fetch(requestUrl, {
        method: "GET",
        headers: { Accept: "application/json" }
    });

    logInfo("库存接口返回响应", {
        productId,
        url: requestUrl,
        ok: response.ok,
        status: response.status,
        statusText: response.statusText
    });

    if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
    }

    const data = await response.json();
    const skusAvailability = Array.isArray(data.skusAvailability) ? data.skusAvailability : [];

    logInfo("库存接口解析完成", {
        productId,
        response: {
            skusAvailability: skusAvailability.map((item) => ({
                sku: String(item.sku),
                availability: item.availability,
                sizeId: item.sizeId ?? item.id ?? null
            }))
        }
    });

    return skusAvailability;
}

function applyTestMode(skusAvailability, monitoredItems, testModeEnabled) {
    if (!testModeEnabled || monitoredItems.length === 0) {
        return;
    }

    const testTarget = monitoredItems[0];
    const matchedSku = skusAvailability.find((skuData) => String(skuData.sku) === testTarget.sku);

    if (matchedSku) {
        logWarn(`当前为测试模式，强制将 SKU ${testTarget.sku} 标记为有货`);
        matchedSku.availability = "in_stock";
    }
}

function logSkuComparison(productId, monitoredItems, skusAvailability, availableMap) {
    const availabilityBySku = new Map(
        skusAvailability.map((skuData) => [String(skuData.sku), skuData.availability || "unknown"])
    );

    logInfo("开始比对监控 SKU 与库存结果", {
        productId,
        monitoredItems: monitoredItems.map((item) => ({
            productId: item.productId,
            sku: item.sku,
            sizeName: item.sizeName
        })),
        availabilitySummary: skusAvailability.map((item) => ({
            sku: String(item.sku),
            availability: item.availability
        }))
    });

    for (const item of monitoredItems) {
        const availability = availabilityBySku.get(item.sku);
        logInfo("监控 SKU 比对结果", {
            productId,
            sku: item.sku,
            sizeName: item.sizeName,
            fetchedAvailability: availability || "not_found",
            matched: availableMap.has(item.sku)
        });
    }
}

async function sendNotification(item) {
    const notificationId = `restock-alert:${item.productId}:${item.sku}:${Date.now()}`;
    const title = item.productName ? `${item.productName} 补货了` : "库存补货通知！";
    const message = item.sizeName
        ? `尺码 ${item.sizeName} 已上架，点击立即前往购买。`
        : "你监控的商品已上架，点击立即前往购买！";

    chrome.notifications.create(notificationId, {
        type: "basic",
        iconUrl: chrome.runtime.getURL("icon.png"),
        title,
        message,
        priority: 2,
        requireInteraction: true
    });

    logInfo("已创建系统通知", {
        notificationId,
        productId: item.productId,
        sku: item.sku
    });

    await rememberNotificationTarget(notificationId, item.productUrl);

    chrome.tabs.query({ lastFocusedWindow: true }, (tabs) => {
        const candidateTab = pickInjectableTab(tabs);

        if (!candidateTab?.id) {
            logWarn("没有找到可注入提示的网页标签页，直接打开商品页", {
                productId: item.productId,
                sku: item.sku
            });
            chrome.tabs.create({ url: item.productUrl, active: true });
            return;
        }

        chrome.scripting.executeScript({
            target: { tabId: candidateTab.id },
            func: showStockOverlay,
            args: [item.productUrl, item.productName, item.sizeName]
        }, () => {
            if (chrome.runtime.lastError) {
                logWarn("无法在当前页面注入提示层，改为直接打开商品页", chrome.runtime.lastError.message);
                chrome.tabs.create({ url: item.productUrl, active: true });
                return;
            }

            logInfo("已在标签页内显示补货提示层", {
                tabId: candidateTab.id,
                productId: item.productId,
                sku: item.sku
            });
            chrome.tabs.update(candidateTab.id, { active: true });
        });
    });
}

function pickInjectableTab(tabs) {
    const injectableTabs = tabs.filter((tab) => isInjectableUrl(tab.url));

    return injectableTabs.find((tab) => tab.active)
        || injectableTabs.find((tab) => tab.url?.includes("zara.com"))
        || injectableTabs[0];
}

function isInjectableUrl(url) {
    return typeof url === "string" && /^(https?:)\/\//.test(url);
}

function showStockOverlay(productUrl, productName, sizeName) {
    const existing = document.getElementById("restock-monitor-overlay");
    if (existing) {
        existing.remove();
    }

    const overlay = document.createElement("div");
    overlay.id = "restock-monitor-overlay";
    overlay.style.cssText = [
        "position:fixed",
        "inset:0",
        "z-index:2147483647",
        "background:rgba(0,0,0,0.45)",
        "display:flex",
        "align-items:center",
        "justify-content:center",
        "padding:16px"
    ].join(";");

    const card = document.createElement("div");
    card.style.cssText = [
        "max-width:420px",
        "width:100%",
        "background:#fff",
        "color:#111",
        "border-radius:16px",
        "padding:24px",
        "box-shadow:0 18px 60px rgba(0,0,0,0.25)",
        "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif",
        "text-align:center"
    ].join(";");

    const title = document.createElement("div");
    title.textContent = "库存补货通知";
    title.style.cssText = "font-size:22px;font-weight:700;margin-bottom:12px";

    const message = document.createElement("div");
    const productLabel = productName || "你监控的商品";
    message.textContent = sizeName
        ? `${productLabel} 的尺码 ${sizeName} 已上架，请尽快前往购买。`
        : `${productLabel} 已上架，请尽快前往购买。`;
    message.style.cssText = "font-size:15px;line-height:1.6;margin-bottom:18px";

    const actions = document.createElement("div");
    actions.style.cssText = "display:flex;gap:12px;justify-content:center;flex-wrap:wrap";

    const openButton = document.createElement("a");
    openButton.href = productUrl;
    openButton.target = "_blank";
    openButton.rel = "noopener noreferrer";
    openButton.textContent = "立即查看";
    openButton.style.cssText = "background:#111;color:#fff;padding:10px 18px;border-radius:999px;text-decoration:none;font-weight:600";

    const closeButton = document.createElement("button");
    closeButton.type = "button";
    closeButton.textContent = "关闭";
    closeButton.style.cssText = "background:#f3f3f3;color:#111;padding:10px 18px;border-radius:999px;border:none;font-weight:600;cursor:pointer";
    closeButton.addEventListener("click", () => overlay.remove());

    actions.appendChild(openButton);
    actions.appendChild(closeButton);
    card.appendChild(title);
    card.appendChild(message);
    card.appendChild(actions);
    overlay.appendChild(card);
    overlay.addEventListener("click", (event) => {
        if (event.target === overlay) {
            overlay.remove();
        }
    });

    document.documentElement.appendChild(overlay);
}

function groupItemsByProduct(items) {
    const groups = new Map();

    for (const item of items) {
        const bucket = groups.get(item.productId) || [];
        bucket.push(item);
        groups.set(item.productId, bucket);
    }

    return groups;
}

function normalizeMonitorItem(item) {
    if (!item?.productId || !item?.sku || !item?.productUrl) {
        throw new Error("监控商品缺少必要字段");
    }

    return {
        productId: String(item.productId),
        sku: String(item.sku),
        sizeName: typeof item.sizeName === "string" ? item.sizeName.trim() : "",
        productName: typeof item.productName === "string" ? item.productName.trim() : "",
        productUrl: String(item.productUrl),
        addedAt: item.addedAt || new Date().toISOString()
    };
}

function normalizeHistoryItem(item) {
    const normalizedItem = normalizeMonitorItem(item);

    return {
        ...normalizedItem,
        detectedAt: item.detectedAt || new Date().toISOString()
    };
}

function makeMonitorKey(item) {
    return `${item.productId}:${item.sku}`;
}

async function loadMonitoredItems() {
    await ensureSyncDataMigrated();
    const result = await chrome.storage.sync.get(MONITORED_PRODUCTS_KEY);
    return Array.isArray(result[MONITORED_PRODUCTS_KEY]) ? result[MONITORED_PRODUCTS_KEY] : [];
}

async function saveMonitoredItems(items) {
    await chrome.storage.sync.set({ [MONITORED_PRODUCTS_KEY]: items });
}

async function loadHistoryItems() {
    await ensureSyncDataMigrated();
    const result = await chrome.storage.sync.get(HISTORY_ITEMS_KEY);
    return Array.isArray(result[HISTORY_ITEMS_KEY]) ? result[HISTORY_ITEMS_KEY] : [];
}

async function saveHistoryItems(items) {
    await chrome.storage.sync.set({ [HISTORY_ITEMS_KEY]: items.slice(0, MAX_HISTORY_ITEMS) });
}

async function appendHistoryItems(items) {
    if (!Array.isArray(items) || items.length === 0) {
        return [];
    }

    const historyItems = await loadHistoryItems();
    const existingKeys = new Set(historyItems.map((item) => makeMonitorKey(item)));
    const newHistoryItems = [];

    for (const item of items) {
        const key = makeMonitorKey(item);
        if (existingKeys.has(key)) {
            continue;
        }

        existingKeys.add(key);
        newHistoryItems.push(normalizeHistoryItem(item));
    }

    if (newHistoryItems.length === 0) {
        return historyItems;
    }

    const nextHistoryItems = [...newHistoryItems, ...historyItems].slice(0, MAX_HISTORY_ITEMS);
    await saveHistoryItems(nextHistoryItems);
    return nextHistoryItems;
}

async function loadNotificationTargets() {
    const result = await chrome.storage.local.get(NOTIFICATION_TARGETS_KEY);
    return result[NOTIFICATION_TARGETS_KEY] || {};
}

async function rememberNotificationTarget(notificationId, url) {
    const notificationTargets = await loadNotificationTargets();
    notificationTargets[notificationId] = { url };
    await chrome.storage.local.set({ [NOTIFICATION_TARGETS_KEY]: notificationTargets });
}

async function getMonitorStatus() {
    const result = await chrome.storage.local.get(MONITOR_STATUS_KEY);
    const storedStatus = result[MONITOR_STATUS_KEY] || {};
    const alarm = await chrome.alarms.get(ALARM_NAME);
    const monitoredItems = await loadMonitoredItems();
    const historyItems = await loadHistoryItems();

    return {
        isChecking: false,
        lastResult: "idle",
        lastMessage: monitoredItems.length > 0 ? "监控运行中" : "当前没有监控项",
        monitoredCount: monitoredItems.length,
        lastCheckAt: "",
        lastCheckFinishedAt: "",
        lastAvailableCount: 0,
        historyCount: historyItems.length,
        lastTriggeredBy: "",
        lastError: "",
        recentAvailabilityRequests: [],
        ...storedStatus,
        monitoredCount: monitoredItems.length,
        historyCount: historyItems.length,
        alarmActive: Boolean(alarm),
        nextCheckAt: alarm?.scheduledTime ? new Date(alarm.scheduledTime).toISOString() : ""
    };
}

async function saveMonitorStatus(patch) {
    const result = await chrome.storage.local.get(MONITOR_STATUS_KEY);
    const currentStatus = result[MONITOR_STATUS_KEY] || {};
    const nextStatus = {
        ...currentStatus,
        ...patch
    };

    await chrome.storage.local.set({ [MONITOR_STATUS_KEY]: nextStatus });
    return nextStatus;
}

async function rememberAvailabilityRequest(productId, url) {
    const result = await chrome.storage.local.get(MONITOR_STATUS_KEY);
    const currentStatus = result[MONITOR_STATUS_KEY] || {};
    const currentRequests = Array.isArray(currentStatus.recentAvailabilityRequests)
        ? currentStatus.recentAvailabilityRequests
        : [];
    const nextRequest = {
        productId: String(productId),
        url,
        checkedAt: new Date().toISOString()
    };
    const dedupedRequests = currentRequests.filter((item) => item.productId !== nextRequest.productId);
    const recentAvailabilityRequests = [nextRequest, ...dedupedRequests].slice(0, 10);

    await saveMonitorStatus({ recentAvailabilityRequests });
}

async function loadTestMode() {
    await ensureSyncDataMigrated();
    const result = await chrome.storage.sync.get(TEST_MODE_KEY);
    return Boolean(result[TEST_MODE_KEY]);
}

async function setTestMode(enabled) {
    await chrome.storage.sync.set({ [TEST_MODE_KEY]: enabled });
    logInfo("测试模式已更新", { enabled });
    await saveMonitorStatus({
        lastMessage: enabled
            ? "Test Mode 已开启，可用于验证通知链路"
            : "Test Mode 已关闭，恢复正常监控模式"
    });

    if (enabled) {
        await checkStock("test-mode");
    }

    return { ok: true, enabled };
}

async function updateAlarmState(items = null) {
    const monitoredItems = items || await loadMonitoredItems();

    if (monitoredItems.length === 0) {
        await chrome.alarms.clear(ALARM_NAME);
        logInfo("当前没有监控项，已停止定时轮询");
        await saveMonitorStatus({
            alarmActive: false,
            nextCheckAt: "",
            monitoredCount: 0
        });
        return;
    }

    const alarm = await chrome.alarms.get(ALARM_NAME);
    if (!alarm) {
        chrome.alarms.create(ALARM_NAME, { periodInMinutes: ALARM_PERIOD_MINUTES });
        logInfo("已启动定时轮询", {
            alarmName: ALARM_NAME,
            periodInMinutes: ALARM_PERIOD_MINUTES,
            monitoredCount: monitoredItems.length
        });
    }

    const activeAlarm = await chrome.alarms.get(ALARM_NAME);
    await saveMonitorStatus({
        alarmActive: Boolean(activeAlarm),
        nextCheckAt: activeAlarm?.scheduledTime ? new Date(activeAlarm.scheduledTime).toISOString() : "",
        monitoredCount: monitoredItems.length
    });
}

function logInfo(message, data) {
    console.log(`[Restock Monitor][${new Date().toISOString()}] ${message}`, data || "");
}

function logWarn(message, data) {
    console.warn(`[Restock Monitor][${new Date().toISOString()}] ${message}`, data || "");
}

function logError(message, error) {
    console.error(`[Restock Monitor][${new Date().toISOString()}] ${message}`, error);
}

async function ensureSyncDataMigrated() {
    if (syncMigrationPromise) {
        return syncMigrationPromise;
    }

    syncMigrationPromise = (async () => {
        for (const key of SYNC_STORAGE_KEYS) {
            const [syncResult, localResult] = await Promise.all([
                chrome.storage.sync.get(key),
                chrome.storage.local.get(key)
            ]);

            if (hasStoredKey(syncResult, key) || !hasStoredKey(localResult, key)) {
                continue;
            }

            await chrome.storage.sync.set({ [key]: localResult[key] });
        }
    })();

    try {
        await syncMigrationPromise;
    } catch (error) {
        syncMigrationPromise = null;
        throw error;
    }
}

function hasStoredKey(source, key) {
    return Object.prototype.hasOwnProperty.call(source || {}, key);
}
