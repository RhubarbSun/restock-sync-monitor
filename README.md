# SKU Restock Sync Monitor

Chrome extension for monitoring selected product SKUs, syncing watch data across devices, and keeping a history of detected restocks.

## Features

- Add out-of-stock SKUs from supported product pages
- Sync monitored items across devices with `chrome.storage.sync`
- Automatically detect restocks and notify the user
- Move detected items into a deduplicated history list
- View monitored items and past restocks in the popup UI
- Support manual checks and test mode

## Storage Design

Synced across devices:

- `monitoredProducts`
- `historyItems`
- `testModeEnabled`

Stored locally on each device:

- `monitorStatus`
- `notificationTargets`

## Load In Chrome

1. Open `chrome://extensions/`
2. Enable Developer mode
3. Click `Load unpacked`
4. Select this project folder

## Notes

- Restock history is deduplicated by `productId + sku`
- To avoid sync quota issues, history keeps the most recent 60 records
