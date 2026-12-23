# 素材出處與授權（CREDITS）

## 音效

| 遊戲中用途 | 原始檔案 | 素材包 | 來源連結 | 授權 | 作者 |
| --- | --- | --- | --- | --- | --- |
| 舊版前段點擊音（`tick`，目前遊戲未播放，仍內嵌於 sfx-data.js） | `drop_003.ogg` | Interface Sounds 1.0 | https://kenney.nl/assets/interface-sounds | CC0 1.0 | Kenney (www.kenney.nl) |
| 舊版中段點擊音（`tickMid`，目前遊戲未播放，仍內嵌於 sfx-data.js） | `glass_003.ogg` | Interface Sounds 1.0 | https://kenney.nl/assets/interface-sounds | CC0 1.0 | Kenney (www.kenney.nl) |
| 成功點擊音（`tickLast`，所有尺寸的每一次成功點擊） | `glass_002.ogg` | Interface Sounds 1.0 | https://kenney.nl/assets/interface-sounds | CC0 1.0 | Kenney (www.kenney.nl) |
| 點錯提示（`bad`） | `bong_001.ogg` | Interface Sounds 1.0 | https://kenney.nl/assets/interface-sounds | CC0 1.0 | Kenney (www.kenney.nl) |
| 完賽音（`finish`） | `confirmation_004.ogg` | Interface Sounds 1.0 | https://kenney.nl/assets/interface-sounds | CC0 1.0 | Kenney (www.kenney.nl) |

- 授權全文：https://creativecommons.org/publicdomain/zero/1.0/ （素材包內 `License.txt`：「free to use in personal, educational and commercial projects」，標示作者非必要）
- 下載日期：2026-12-23，從 Kenney 官網直接下載 zip（免帳號）
- 處理方式：用 ffmpeg 裁掉前後靜音、尾端 30ms 淡出、響度正規化，轉成 16-bit 單聲道 32kHz WAV，以 base64 內嵌在 `sfx-data.js`（直接開 `index.html` 也能播放）。三段點擊音皆以原速播放（不變速），各段用不同音色區分進度。原先的 `confirmation_001.ogg` 階段插播提示音已移除不再使用。
