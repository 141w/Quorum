# agent-hud bot 动画系统 · 移植声明

## 来源

`refs/agent-hud-open/src/packages/hud/src/bots/`（31 个 .ts）+ `release-canvas.ts`，
共约 5400 行，来自 **agent-hud-open**（https://github.com/jazzzhen/agent-hud-open）。

## 许可证

agent-hud-open 为 **Apache-2.0**（见 `refs/agent-hud-open/LICENSE`）。
Apache-2.0 允许在另一项目中再分发与修改，条件是：

1. 保留版权与许可声明；
2. 保留 NOTICE 文件（如有）；
3. 标注被修改的文件；
4. 保留随源代码分发的 ATTRIBUTIONS。

本目录满足上述条件的方式：
- 本文件即声明；
- `agent-artwork.ts` 是被改写过的垫片（素材指向 Quorum 自己的 SVG），
  文件头已标注与原版的差别；
- `index.ts` 是新增的入口（原项目用 React 组件 `BotMark.tsx`，这里改成普通 DOM）；
- `clawd-sheet.ts` 改了一行 JSON 路径（`../assets/` → `./assets/`）；
- `quorum-mark.js` 是**新增的 Quorum 专属绘制器**（非移植）：群主的六人会诊分层动画，
  与 `createBotMark` 接口同构；素材来自 `web/assets/quorum/*`，不依赖通用 bot 的透明轮廓推导；
- `agent-artwork.js` / `index.js` 增加 quorum 映射与导出；
- 其余 30 个文件由 `tsc` 机械转译为 `.js`，**业务逻辑一行未改**（只擦类型、
  并按 ES module 规范补 `.js` 扩展名）。

## Clawd 精灵数据

`assets/clawd-sprites.json` 是 **Anthropic 原始的 Clawd 精灵表**，
原项目注释即声明 "Original Anthropic sprite data; attribution is retained in
assets/THIRD_PARTY_NOTICES.txt"。这是 Anthropic 的美术资产/商标，
**对外分发前需另行确认授权**；本地原型自用可保留署名。

## 未引入的东西

参考项目 `assets/` 下的 22 个原厂 PNG（claude.png / chatgpt.png / cursor.png 等）
**没有复制进本仓库**——它们是各厂商商标图，原项目 README 写明 "unchanged copies
from agent-hud-native-open"。本移植用 Quorum 自己的 `web/assets/*.svg` 作素材。

## 如何重新生成

```bash
cd web/vendor/bots
# 1. 从参照仓库同步 .ts（不含被改写的三个文件）
cp <refs>/agent-hud-open/src/packages/hud/src/bots/*.ts .
cp <refs>/agent-hud-open/src/packages/hud/src/release-canvas.ts .
# 2. 恢复本仓库的改写（agent-artwork.ts / index.ts / clawd-sheet.ts 的路径）
# 3. 转译 + 补扩展名
<repo>/node_modules/.bin/tsc -p tsconfig.json
python3 - <<'PY'
import re, glob
for f in glob.glob('*.js'):
    s=open(f,encoding='utf-8').read(); o=s
    def fix(m):
        q,p=m.group(2),m.group(3)
        return m.group(1)+q+p+'.js'+q if (p.startswith('.') and not p.endswith('.js') and not p.endswith('.json')) else m.group(0)
    s=re.sub(r'(from\s+)(["\'])([^"\']+)(["\'])', fix, s)
    if s!=o: open(f,'w',encoding='utf-8').write(s)
PY
```
