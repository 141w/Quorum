# Quorum 控制台原型

这是 Design（canvas）工程，不是可独立打开的静态站点。

## 运行时依赖

每个 `.dc.html` 都保留 `<script src="./support.js"></script>`。Design 编辑器打开画布时会把这行替换为自身运行时，并提供 `DCLogic`；仓库中不需要也不应新增 `support.js`。不要用浏览器直接打开 `.dc.html` 作为验收依据。

## 回归测试

在仓库根目录运行：

```sh
node --test designs/quorum-prototype/tests/prototype-regression.test.mjs
```

套件不靠整页字符串比对：它解析标签属性、读 `renderVals()` 的实际输出（在 vm 里用最小 `DCLogic` 跑组件脚本），
并从 token 现算对比度。改属性顺序、换等价中文措辞、调整样式串空格都不该让测试失败；改坏交互、丢掉 ARIA
状态、把颜色调暗才该失败。

## 原型约定

- **不假装持久化。** 设置页的保存按钮写「演示保存（不写入）」，并在状态行说明「未写入 hub.json / models.json」；
  不要出现「已保存 · 已热更新」这类承诺。
- **不留死控件。** 按钮要么接上 `onClick` 改变本地 state，要么从页面里去掉。
- **状态示例不跳转。** 只有「已完成」线程有详情页；会诊中 / 失败等条目是状态示例，用 `data-thread-example` 标注并写明不跳转，
  不能让读者点进去看到另一条线程的完成态内容。
- **当前页有标记。** 设置与线程导航用 `aria-current="page"` 标出当前项。
- **可达性写进页面。** 原生控件要有可见的 `:focus-visible` 焦点环（对比度 ≥3:1），并遵守 `prefers-reduced-motion`。
- **不写本机路径。** 文档里的配置目录用 `$HOME/...` 这类占位写法，避免把个人用户名留在仓库里。
