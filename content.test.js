const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { JSDOM } = require("jsdom");

const contentScript = fs.readFileSync(path.join(__dirname, "content.js"), "utf8");

test("extractSizeCatalog parses sizes from inline product data", async (t) => {
    const { window } = bootstrapPage();
    t.after(() => window.close());

    await flush();

    const sizeCatalog = toPlain(window.extractSizeCatalog());
    assert.deepEqual(sizeCatalog, [
        { sku: "111", name: "S", availability: "out_of_stock" },
        { sku: "222", name: "M", availability: "in_stock" }
    ]);
});

test("mixed stock pages only render monitor button for unavailable sizes", async (t) => {
    const { window } = bootstrapPage();
    t.after(() => window.close());

    await flush();

    const sizeItems = window.document.querySelectorAll(".size-selector-sizes__size");
    assert.equal(sizeItems.length, 2);
    assert.equal(sizeItems[0].querySelectorAll(".zara-monitor-button").length, 1);
    assert.equal(sizeItems[1].querySelectorAll(".zara-monitor-button").length, 0);
    assert.equal(sizeItems[0].querySelector(".zara-monitor-button")?.textContent, "監視に追加");
});

test("already monitored sizes render as disabled monitored state", async (t) => {
    const { window } = bootstrapPage({
        monitoredItems: [{
            productId: "532662304",
            sku: "111",
            sizeName: "S",
            productName: "测试商品",
            productUrl: "https://www.zara.com/jp/ja/test-product-p123.html?v1=532662304"
        }]
    });
    t.after(() => window.close());

    await flush();

    const button = window.document.querySelector(".zara-monitor-button");
    const removeButton = window.document.querySelector(".zara-monitor-remove-button");
    assert.ok(button);
    assert.ok(removeButton);
    assert.equal(button.textContent, "監視中");
    assert.equal(button.disabled, true);
    assert.equal(removeButton.textContent, "削除");
    assert.equal(removeButton.style.display, "block");
});

test("clicking monitor button sends add-monitor-item payload", async (t) => {
    const { window, runtimeMessages } = bootstrapPage();
    t.after(() => window.close());

    await flush();

    const button = window.document.querySelector(".zara-monitor-button");
    assert.ok(button);

    button.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
    await flush();

    const addMessage = toPlain(runtimeMessages.find((message) => message.type === "add-monitor-item"));
    assert.deepEqual(addMessage, {
        type: "add-monitor-item",
        item: {
            productId: "532662304",
            sku: "111",
            sizeName: "S",
            productName: "测试商品",
            productUrl: "https://www.zara.com/jp/ja/test-product-p123.html?v1=532662304"
        }
    });
    assert.equal(button.textContent, "監視中");
    assert.equal(button.disabled, true);
});

test("clicking remove button sends remove-monitor-item payload", async (t) => {
    const { window, runtimeMessages } = bootstrapPage({
        monitoredItems: [{
            productId: "532662304",
            sku: "111",
            sizeName: "S",
            productName: "测试商品",
            productUrl: "https://www.zara.com/jp/ja/test-product-p123.html?v1=532662304"
        }]
    });
    t.after(() => window.close());

    await flush();

    const removeButton = window.document.querySelector(".zara-monitor-remove-button");
    assert.ok(removeButton);

    removeButton.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
    await flush();

    const removeMessage = toPlain(runtimeMessages.find((message) => message.type === "remove-monitor-item"));
    assert.deepEqual(removeMessage, {
        type: "remove-monitor-item",
        key: "532662304:111"
    });
});

test("all-out-of-stock pages without size item DOM still render fallback monitor buttons", async (t) => {
    const { window } = bootstrapPage({
        html: buildAllOutOfStockHtml()
    });
    t.after(() => window.close());

    await flush();

    const sizeItems = window.document.querySelectorAll(".size-selector-sizes__size");
    const buttons = window.document.querySelectorAll(".zara-monitor-button");

    assert.equal(sizeItems.length, 2);
    assert.equal(buttons.length, 2);
    assert.deepEqual(
        Array.from(buttons, (button) => button.textContent),
        ["監視に追加", "監視に追加"]
    );
});

test("fallback monitor buttons reuse add-monitor-item flow", async (t) => {
    const { window, runtimeMessages } = bootstrapPage({
        html: buildAllOutOfStockHtml()
    });
    t.after(() => window.close());

    await flush();

    const buttons = window.document.querySelectorAll(".zara-monitor-button");
    assert.equal(buttons.length, 2);

    buttons[1].dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
    await flush();

    const addMessage = toPlain(runtimeMessages.find((message) => message.type === "add-monitor-item"));
    assert.deepEqual(addMessage, {
        type: "add-monitor-item",
        item: {
            productId: "532662304",
            sku: "444",
            sizeName: "M",
            productName: "测试商品",
            productUrl: "https://www.zara.com/jp/ja/test-product-p123.html?v1=532662304"
        }
    });
});

test("fallback size items stay stable after storage-driven rerender", async (t) => {
    const { window, triggerStorageChange } = bootstrapPage({
        html: buildAllOutOfStockHtml()
    });
    t.after(() => window.close());

    await flush();

    const beforeItems = Array.from(window.document.querySelectorAll(".zara-monitor-fallback-size-item"));
    assert.equal(beforeItems.length, 2);

    triggerStorageChange({
        monitoredProducts: {
            newValue: [{
                productId: "532662304",
                sku: "333",
                sizeName: "S",
                productName: "测试商品",
                productUrl: "https://www.zara.com/jp/ja/test-product-p123.html?v1=532662304"
            }]
        }
    }, "sync");
    await flush();

    const afterItems = Array.from(window.document.querySelectorAll(".zara-monitor-fallback-size-item"));
    assert.equal(afterItems.length, 2);
    assert.equal(afterItems[0], beforeItems[0]);
    assert.equal(afterItems[1], beforeItems[1]);
    assert.equal(afterItems[0].querySelector(".zara-monitor-button")?.textContent, "監視中");
    assert.equal(afterItems[0].querySelector(".zara-monitor-button")?.disabled, true);
    assert.equal(afterItems[0].querySelector(".zara-monitor-remove-button")?.style.display, "block");
});

test("fallback remove button reuses remove-monitor-item flow", async (t) => {
    const { window, runtimeMessages, triggerStorageChange } = bootstrapPage({
        html: buildAllOutOfStockHtml()
    });
    t.after(() => window.close());

    await flush();

    triggerStorageChange({
        monitoredProducts: {
            newValue: [{
                productId: "532662304",
                sku: "333",
                sizeName: "S",
                productName: "测试商品",
                productUrl: "https://www.zara.com/jp/ja/test-product-p123.html?v1=532662304"
            }]
        }
    }, "sync");
    await flush();

    const removeButton = window.document.querySelector(".zara-monitor-fallback-size-item .zara-monitor-remove-button");
    assert.ok(removeButton);
    assert.equal(removeButton.style.display, "block");

    removeButton.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
    await flush();

    const removeMessage = toPlain(runtimeMessages.find((message) => message.type === "remove-monitor-item"));
    assert.deepEqual(removeMessage, {
        type: "remove-monitor-item",
        key: "532662304:333"
    });
});

function bootstrapPage(options = {}) {
    const runtimeMessages = [];
    const monitoredItems = options.monitoredItems || [];
    const storageListeners = [];
    const dom = new JSDOM(options.html || buildHtml(), {
        url: "https://www.zara.com/jp/ja/test-product-p123.html?v1=532662304",
        runScripts: "outside-only"
    });

    dom.window.requestAnimationFrame = (callback) => {
        callback();
        return 1;
    };

    dom.window.MutationObserver = class MutationObserver {
        constructor() {}
        observe() {}
        disconnect() {}
    };

    dom.window.chrome = {
        runtime: {
            lastError: null,
            sendMessage(message, callback) {
                runtimeMessages.push(message);

                if (message.type === "get-monitored-items") {
                    callback({ ok: true, items: monitoredItems });
                    return;
                }

                if (message.type === "add-monitor-item") {
                    callback({ ok: true });
                    return;
                }

                if (message.type === "remove-monitor-item") {
                    callback({ ok: true });
                    return;
                }

                callback({ ok: true });
            }
        },
        storage: {
            onChanged: {
                addListener(listener) {
                    storageListeners.push(listener);
                }
            }
        }
    };

    dom.window.eval(contentScript);

    return {
        window: dom.window,
        runtimeMessages,
        triggerStorageChange(changes, areaName) {
            for (const listener of storageListeners) {
                listener(changes, areaName);
            }
        }
    };
}

function buildHtml() {
    return `<!DOCTYPE html>
    <html lang="ja">
    <head>
      <meta property="og:title" content="测试商品">
      <title>测试商品</title>
    </head>
    <body>
      <div class="size-selector">
        <div class="size-selector-sizes">
          <div class="size-selector-sizes__size size-selector-sizes-size--unavailable">
            <button class="size-selector-sizes-size__button" data-qa-action="size-out-of-stock"></button>
            <span data-qa-qualifier="size-selector-sizes-size-label">S</span>
          </div>
          <div class="size-selector-sizes__size">
            <button class="size-selector-sizes-size__button" data-qa-action="size-select"></button>
            <span data-qa-qualifier="size-selector-sizes-size-label">M</span>
          </div>
        </div>
      </div>
      <script>
        window.__PRODUCT_DATA__ = {
          "sizes": [
            { "availability": "out_of_stock", "name": "S", "sku": 111 },
            { "availability": "in_stock", "name": "M", "sku": 222 }
          ]
        };
      </script>
    </body>
    </html>`;
}

function buildAllOutOfStockHtml() {
    return `<!DOCTYPE html>
    <html lang="ja">
    <head>
      <meta property="og:title" content="测试商品">
      <title>测试商品</title>
    </head>
    <body>
      <div class="product-detail-size-selector-std product-detail-info__size-selector">
        <div class="product-detail-size-selector-std__wrapper">
          <div class="product-detail-cart-buttons__main-action">
            <button type="button">类似商品</button>
          </div>
        </div>
      </div>
      <script>
        window.__PRODUCT_DATA__ = {
          "sizes": [
            { "availability": "out_of_stock", "name": "S", "sku": 333 },
            { "availability": "out_of_stock", "name": "M", "sku": 444 }
          ]
        };
      </script>
    </body>
    </html>`;
}

async function flush() {
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
}

function toPlain(value) {
    return JSON.parse(JSON.stringify(value));
}
