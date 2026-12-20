# Quorum 控制台原型

这是 Design（canvas）工程，不是可独立打开的静态站点。

## 运行时依赖

每个 `.dc.html` 都保留 `<script src="./support.js"></script>`。Design 编辑器打开画布时会把这行替换为自身运行时，并提供 `DCLogic`；仓库中不需要也不应新增 `support.js`。不要用浏览器直接打开 `.dc.html` 作为验收依据。

## 回归测试

在仓库根目录运行：

```sh
node --test designs/quorum-prototype/tests/prototype-regression.test.mjs
```
