const MONITOR_BUTTON_CLASS = "zara-monitor-button";
const REMOVE_BUTTON_CLASS = "zara-monitor-remove-button";
const MONITOR_ACTION_CLASS = "zara-monitor-action";
const MONITORED_PRODUCTS_KEY = "monitoredProducts";
const FALLBACK_SIZE_LIST_CLASS = "zara-monitor-fallback-size-list";
const FALLBACK_SIZE_ITEM_CLASS = "zara-monitor-fallback-size-item";

if (isProductPage()) {
    initializeMonitorButtons();
}

async function initializeMonitorButtons() {
    const sizeCatalog = extractSizeCatalog();
    if (sizeCatalog.length === 0) {
        console.warn("Restock Monitor: 未能从页面中解析到尺码数据");
        return;
    }

    let monitoredKeys = await loadMonitoredKeys();
    const productId = getProductId();
    let renderScheduled = false;

    const renderButtons = () => {
        renderScheduled = false;
        ensureFallbackSizeItems(sizeCatalog);

        for (const sizeItem of findSizeItems()) {
            const labelElement = sizeItem.querySelector("[data-qa-qualifier='size-selector-sizes-size-label']");
            if (!labelElement) {
                continue;
            }

            const sizeInfo = resolveSizeInfo(labelElement, sizeCatalog);
            if (!sizeInfo) {
                continue;
            }

            const monitorKey = makeMonitorKey({ productId, sku: sizeInfo.sku });
            let actionContainer = sizeItem.querySelector(`.${MONITOR_ACTION_CLASS}[data-monitor-key="${monitorKey}"]`);
            let button = actionContainer?.querySelector(`.${MONITOR_BUTTON_CLASS}`) || null;
            let removeButton = actionContainer?.querySelector(`.${REMOVE_BUTTON_CLASS}`) || null;

            if (!shouldShowMonitorButton(sizeItem, sizeInfo)) {
                actionContainer?.remove();
                continue;
            }

            if (!button || !removeButton) {
                actionContainer = document.createElement("div");
                actionContainer.className = MONITOR_ACTION_CLASS;
                actionContainer.dataset.monitorKey = monitorKey;
                actionContainer.style.cssText = "display:flex;gap:8px;align-items:center;margin-top:8px";

                button = createMonitorButton(sizeInfo, productId, monitorKey, () => monitoredKeys);
                removeButton = createRemoveButton(monitorKey, () => monitoredKeys);
                actionContainer.appendChild(button);
                actionContainer.appendChild(removeButton);
                sizeItem.appendChild(actionContainer);
            }

            updateButtonState(button, monitoredKeys.has(monitorKey));
            updateRemoveButtonState(removeButton, monitoredKeys.has(monitorKey));
        }
    };

    const scheduleRender = () => {
        if (renderScheduled) {
            return;
        }

        renderScheduled = true;
        requestAnimationFrame(renderButtons);
    };

    renderButtons();

    const observer = new MutationObserver((mutations) => {
        if (mutations.some((mutation) => shouldHandleMutation(mutation))) {
            scheduleRender();
        }
    });

    observer.observe(document.body, {
        childList: true,
        subtree: true
    });

    chrome.storage.onChanged.addListener((changes, areaName) => {
        if (areaName !== "sync" || !changes[MONITORED_PRODUCTS_KEY]) {
            return;
        }

        monitoredKeys = new Set(
            (changes[MONITORED_PRODUCTS_KEY].newValue || []).map((item) => makeMonitorKey(item))
        );
        scheduleRender();
    });
}

function isProductPage() {
    return /-p\d+\.html$/i.test(location.pathname);
}

function findSizeItems() {
    return Array.from(document.querySelectorAll(".size-selector-sizes__size"));
}

function findNativeSizeItems() {
    return findSizeItems().filter((item) => !item.classList.contains(FALLBACK_SIZE_ITEM_CLASS));
}

function ensureFallbackSizeItems(sizeCatalog) {
    if (findNativeSizeItems().length > 0) {
        removeFallbackSizeItems();
        return;
    }

    const mountTarget = findFallbackMountTarget();
    if (!mountTarget) {
        return;
    }

    let fallbackList = mountTarget.querySelector(`.${FALLBACK_SIZE_LIST_CLASS}`);
    if (!fallbackList) {
        fallbackList = document.createElement("div");
        fallbackList.className = `size-selector-sizes ${FALLBACK_SIZE_LIST_CLASS}`;
        fallbackList.style.cssText = "display:flex;flex-direction:column;gap:8px;margin-top:12px";
        mountTarget.appendChild(fallbackList);
    }

    const unavailableSizes = sizeCatalog.filter((size) => size.availability === "out_of_stock");
    const sizeNames = new Set(unavailableSizes.map((size) => size.name));

    for (const child of Array.from(fallbackList.children)) {
        if (!sizeNames.has(child.dataset.sizeName)) {
            child.remove();
        }
    }

    for (const size of unavailableSizes) {
        let sizeItem = fallbackList.querySelector(`.${FALLBACK_SIZE_ITEM_CLASS}[data-size-name="${escapeAttribute(size.name)}"]`);
        if (!sizeItem) {
            sizeItem = createFallbackSizeItem(size.name);
            fallbackList.appendChild(sizeItem);
        }
    }
}

function removeFallbackSizeItems() {
    document.querySelectorAll(`.${FALLBACK_SIZE_LIST_CLASS}`).forEach((node) => node.remove());
}

function findFallbackMountTarget() {
    return document.querySelector(".product-detail-size-selector-std__wrapper")
        || document.querySelector(".product-detail-info__size-selector")
        || null;
}

function createFallbackSizeItem(sizeName) {
    const sizeItem = document.createElement("div");
    sizeItem.className = `size-selector-sizes__size size-selector-sizes-size--unavailable ${FALLBACK_SIZE_ITEM_CLASS}`;
    sizeItem.dataset.sizeName = sizeName;
    sizeItem.style.cssText = "display:flex;flex-direction:column;gap:8px;padding:8px 0;border-top:1px solid #e5e5e5";

    const label = document.createElement("span");
    label.setAttribute("data-qa-qualifier", "size-selector-sizes-size-label");
    label.textContent = sizeName;
    label.style.cssText = "font-size:13px;color:#111";

    sizeItem.appendChild(label);
    return sizeItem;
}

function shouldHandleMutation(mutation) {
    const nodes = [
        ...Array.from(mutation.addedNodes || []),
        ...Array.from(mutation.removedNodes || [])
    ];

    if (nodes.some((node) => isMonitorNode(node))) {
        return false;
    }

    if (nodes.some((node) => isSizeSelectorNode(node))) {
        return true;
    }

    return isSizeSelectorNode(mutation.target);
}

function isMonitorNode(node) {
    return isElement(node) && (
        node.classList.contains(MONITOR_ACTION_CLASS)
        || node.classList.contains(MONITOR_BUTTON_CLASS)
        || node.closest(`.${MONITOR_ACTION_CLASS}`)
    );
}

function isSizeSelectorNode(node) {
    return isElement(node) && (
        node.classList.contains("size-selector")
        || node.classList.contains("size-selector-sizes")
        || node.classList.contains("size-selector-sizes__size")
        || node.matches("[data-qa-qualifier='size-selector-sizes-size-label']")
        || Boolean(node.closest(".size-selector"))
    );
}

function isElement(node) {
    return node?.nodeType === Node.ELEMENT_NODE;
}

function resolveSizeInfo(labelElement, sizeCatalog) {
    const label = normalizeText(labelElement.textContent || "");
    return sizeCatalog.find((size) => isSameSizeLabel(size.name, label)) || null;
}

function shouldShowMonitorButton(sizeItem, sizeInfo) {
    if (sizeInfo.availability === "out_of_stock") {
        return true;
    }

    const sizeButton = sizeItem.querySelector(".size-selector-sizes-size__button");
    return sizeItem.classList.contains("size-selector-sizes-size--unavailable")
        || sizeItem.classList.contains("size-selector-sizes__size--disabled")
        || sizeButton?.dataset.qaAction === "size-out-of-stock";
}

function extractSizeCatalog() {
    const candidates = [];

    for (const script of Array.from(document.scripts)) {
        const content = script.textContent || "";
        if (!content.includes("\"sizes\"") || !content.includes("\"sku\"")) {
            continue;
        }

        for (const arrayText of extractJsonArraysByKey(content, "sizes")) {
            try {
                const parsed = JSON.parse(arrayText);
                if (Array.isArray(parsed) && parsed.some((item) => item?.sku && item?.name)) {
                    candidates.push(parsed);
                }
            } catch (error) {
                console.warn("Restock Monitor: 解析尺码 JSON 失败", error);
            }
        }
    }

    const bestMatch = candidates.sort((left, right) => right.length - left.length)[0] || [];
    return bestMatch
        .filter((item) => item?.sku && item?.name)
        .map((item) => ({
            sku: String(item.sku),
            name: String(item.name).trim(),
            availability: item.availability || "unknown"
        }));
}

function extractJsonArraysByKey(source, key) {
    const matches = [];
    const needle = `"${key}"`;
    let searchStart = 0;

    while (searchStart < source.length) {
        const keyIndex = source.indexOf(needle, searchStart);
        if (keyIndex === -1) {
            break;
        }

        const colonIndex = source.indexOf(":", keyIndex + needle.length);
        const bracketStart = source.indexOf("[", colonIndex);
        if (colonIndex === -1 || bracketStart === -1) {
            break;
        }

        const bracketEnd = findMatchingBracket(source, bracketStart);
        if (bracketEnd === -1) {
            searchStart = bracketStart + 1;
            continue;
        }

        matches.push(source.slice(bracketStart, bracketEnd + 1));
        searchStart = bracketEnd + 1;
    }

    return matches;
}

function findMatchingBracket(source, startIndex) {
    let depth = 0;
    let inString = false;
    let isEscaped = false;

    for (let index = startIndex; index < source.length; index += 1) {
        const char = source[index];

        if (inString) {
            if (isEscaped) {
                isEscaped = false;
                continue;
            }

            if (char === "\\") {
                isEscaped = true;
                continue;
            }

            if (char === "\"") {
                inString = false;
            }

            continue;
        }

        if (char === "\"") {
            inString = true;
            continue;
        }

        if (char === "[") {
            depth += 1;
            continue;
        }

        if (char === "]") {
            depth -= 1;
            if (depth === 0) {
                return index;
            }
        }
    }

    return -1;
}

function createMonitorButton(sizeInfo, productId, monitorKey, getMonitoredKeys) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = MONITOR_BUTTON_CLASS;
    button.dataset.monitorKey = monitorKey;
    button.style.cssText = [
        "display:block",
        "width:100%",
        "padding:8px 12px",
        "border:1px solid #111",
        "border-radius:999px",
        "background:#fff",
        "color:#111",
        "font-size:12px",
        "font-weight:600",
        "cursor:pointer",
        "white-space:nowrap"
    ].join(";");

    button.addEventListener("click", async (event) => {
        event.preventDefault();
        event.stopPropagation();

        if (getMonitoredKeys().has(monitorKey)) {
            return;
        }

        button.disabled = true;
        button.textContent = "追加中...";

        try {
            const response = await sendRuntimeMessage({
                type: "add-monitor-item",
                item: {
                    productId,
                    sku: sizeInfo.sku,
                    sizeName: sizeInfo.name,
                    productName: getProductName(),
                    productUrl: location.href
                }
            });

            if (!response?.ok) {
                throw new Error(response?.error || "未知错误");
            }

            updateButtonState(button, true);
        } catch (error) {
            console.error("Restock Monitor: 添加监控商品失败", error);
            button.disabled = false;
            button.textContent = "監視に追加";
        }
    });

    updateButtonState(button, getMonitoredKeys().has(monitorKey));
    return button;
}

function createRemoveButton(monitorKey, getMonitoredKeys) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = REMOVE_BUTTON_CLASS;
    button.dataset.monitorKey = monitorKey;
    button.style.cssText = [
        "display:none",
        "padding:8px 12px",
        "border:1px solid #d0d0d0",
        "border-radius:999px",
        "background:#f5f5f5",
        "color:#111",
        "font-size:12px",
        "font-weight:600",
        "cursor:pointer",
        "white-space:nowrap"
    ].join(";");
    button.textContent = "削除";

    button.addEventListener("click", async (event) => {
        event.preventDefault();
        event.stopPropagation();

        if (!getMonitoredKeys().has(monitorKey)) {
            return;
        }

        button.disabled = true;

        try {
            const response = await sendRuntimeMessage({ type: "remove-monitor-item", key: monitorKey });
            if (!response?.ok) {
                throw new Error(response?.error || "未知错误");
            }
        } catch (error) {
            console.error("Restock Monitor: 删除监控商品失败", error);
            button.disabled = false;
        }
    });

    return button;
}

function updateButtonState(button, isMonitored) {
    button.disabled = isMonitored;
    button.textContent = isMonitored ? "監視中" : "監視に追加";
    button.style.opacity = isMonitored ? "0.6" : "1";
}

function updateRemoveButtonState(button, isMonitored) {
    button.style.display = isMonitored ? "block" : "none";
    button.disabled = false;
}

function getProductId() {
    const url = new URL(location.href);
    const productIdFromSearch = url.searchParams.get("v1");

    if (productIdFromSearch) {
        return productIdFromSearch;
    }

    const matchedProductId = document.documentElement.innerHTML.match(/"productId"\s*:\s*(\d+)/);
    if (matchedProductId) {
        return matchedProductId[1];
    }

    throw new Error("未能识别当前商品的 product id");
}

function getProductName() {
    return document.querySelector("meta[property='og:title']")?.content?.trim()
        || document.querySelector("h1")?.textContent?.trim()
        || document.title.trim();
}

function normalizeText(text) {
    return text.replace(/\s+/g, " ").trim();
}

function isSameSizeLabel(left, right) {
    const normalizedLeft = normalizeText(left);
    const normalizedRight = normalizeText(right);

    return normalizedLeft === normalizedRight
        || normalizedLeft.includes(normalizedRight)
        || normalizedRight.includes(normalizedLeft);
}

function makeMonitorKey(item) {
    return `${item.productId}:${item.sku}`;
}

function escapeAttribute(value) {
    return String(value).replace(/"/g, "\\\"");
}

async function loadMonitoredKeys() {
    const response = await sendRuntimeMessage({ type: "get-monitored-items" });
    const items = response?.ok && Array.isArray(response.items) ? response.items : [];
    return new Set(items.map((item) => makeMonitorKey(item)));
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
