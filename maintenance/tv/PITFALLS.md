# 踩坑记录（电视线）

> 每条：现象 → 原因 → 解法。**动手前先扫一遍。**

## 1. `INSTALL_FAILED_NO_MATCHING_ABIS`
电视 `ro.product.cpu.abilist` = `armeabi-v7a,armeabi`，而手机线产物是 arm64。
构建必须 `--target armv7`（workflow 默认已改）。

## 2. 样式全失效：logo 变巨大、底部导航发白
电视 WebView 是 **Chromium 74**：
- 不支持 `:where()` → Tailwind preflight 的按钮重置整条被丢弃，按钮露出系统默认 `#EFEFEF` 底色
- 不支持 `inset` 简写（Chrome 87+）→ `inset-0` 失效，固定层退化成内容宽度

解法：`public/css/tv-compat.css` 用长写法补回（`button{background:transparent}`、`.inset-0{top/right/bottom/left}`）。

## 3. 搜索/详情/豆瓣/筛选整条链不工作
5 个文件用了 `?.`/`??`：`apiSearchHandlers.js`、`apiDetailHandlers.js`、`search_logic.js`、`douban_logic.js`、`douban_filters.js`。
Chromium 74 解析失败 → 整个文件不执行 → `initDouban` 未定义、搜索结果渲染缺失。

验证方法：在电视 WebView 里 `new Function(源码)` 逐个试。
解法：Babel（`targets: chrome 74`）降级 `public/js` 全部文件后再提交。

## 4. 搜索按钮选不中
输入框聚焦后网页一直处于编辑态，方向键被输入框吃掉（光标/选区在动）。
解法（进行中）：自绘键盘 + 输入态由网页显式上报原生；不再依赖 `isAcceptingText()`。

## 5. 全屏后没有控制条、返回直接回首页
自己加的“开播自动进影院全屏”把页面控制条（含换源）盖住；OK 又被拦成播放暂停；没有返回栈。
解法（待做）：去掉自动全屏；OK 进全屏，全屏内 OK 呼出控制条，BACK 先退全屏回原页面。

## 6. 底部导航和内容重叠
导航是 `position:fixed` 的 72px 条，最后一行卡片被压住，方向键也在两者间乱跳。
解法：内容区底部留 88px；导航内左右只在导航里走，内容区优先。

## 7. 豆瓣“接口 200 但页面空”
Tauri 命令 `make_http_request` 调豆瓣是通的（200），空是因为 `douban_logic.js` 没执行（见第 3 条），不是网络。
