# 素材出處與授權（CREDITS）

## 音效

| 遊戲中用途 | 原始檔案 | 素材包 | 來源連結 | 授權 | 作者 |
| --- | --- | --- | --- | --- | --- |
| 每格點擊音（`tick`） | `drop_003.ogg` | Interface Sounds 1.0 | https://kenney.nl/assets/interface-sounds | CC0 1.0 | Kenney (www.kenney.nl) |
| 階段升級提示（`milestone`） | `confirmation_001.ogg` | Interface Sounds 1.0 | https://kenney.nl/assets/interface-sounds | CC0 1.0 | Kenney (www.kenney.nl) |
| 點錯提示（`bad`） | `bong_001.ogg` | Interface Sounds 1.0 | https://kenney.nl/assets/interface-sounds | CC0 1.0 | Kenney (www.kenney.nl) |
| 完賽音（`finish`） | `confirmation_004.ogg` | Interface Sounds 1.0 | https://kenney.nl/assets/interface-sounds | CC0 1.0 | Kenney (www.kenney.nl) |

- 授權全文：https://creativecommons.org/publicdomain/zero/1.0/ （素材包內 `License.txt`：「free to use in personal, educational and commercial projects」，標示作者非必要）
- 下載日期：2026-12-23，從 Kenney 官網直接下載 zip（免帳號）
- 處理方式：用 ffmpeg 裁掉前後靜音、尾端 30ms 淡出、響度正規化，轉成 16-bit 單聲道 32kHz WAV，以 base64 內嵌在 `sfx-data.js`（直接開 `index.html` 也能播放）。遊戲中依階段用播放速率升高音高（一個八度內）。
