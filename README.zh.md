# dsh-panel-pin-persistence

DeepSeek Harness 的侧边栏面板固定持久化插件：从左侧栏取消固定的面板在 app 重启、插件重载和 HMR 之后保持取消固定。核心把侧边栏的固定状态放在内存里，每次重启都从“全部固定”开始；本插件记录侧边栏自身的固定状态，并在侧边栏注册时重放。它不添加任何界面。

[English](README.md) | 中文

要求 DeepSeek Harness 0.2.3-alpha.3 或更新版本。

## 安装

在插件页通过 npm 或 Git 源安装本包，或使用 `dsh plugin install`。包内的 `cordis.patch.yml` 插入 Host 行，Web 客户端从同一个包读取 `./client` bundle；`lib/` 随包发布，无需构建。

## 工作方式

- 插件通过公开的槽账本（`ctx.slots.entriesOfSlot('sidebar')`）读取界面正在渲染的侧边栏注册项，调用其 owner 的 `inject` 业务面，拿到侧边栏界面所用的同一对 `setPinned` 修改入口与 `hooks.entryPins` 可观察对象。
- 绑定时通过 `setPinned(id, false)` 重放已存储的取消固定面板 id；此后的每次变化，无论来自行尾取消固定按钮还是“更多”菜单，都会写回 `localStorage`。
- 绑定时侧边栏已有取消固定的面板（例如插件在运行中被启用），以当前状态为准并写入存储；存储值永远不会覆盖更新的界面状态。
- 通过槽账本订阅实现重绑：侧边栏重载（HMR 或插件重启）后，新 store 再次从存储恢复。
- 所有失败都被隔离：损坏的存储按空处理，侧边栏业务面不可读或不受支持时插件保持不激活并输出一条 console 说明，存储写入失败保留内存状态。

## 存储

键为 `dsh.slot.manual-order.sidebar.panellist.v1`，内容是 `{"unpinned":["<面板 id>",…]}`。这是核心在固定状态持久化还在核心内时使用的键；核心如今忽略它，由本插件接管，旧版本留下的值仍然可以恢复。固定的“插件”面板不能被存储或取消固定。Web 端按 origin 保存，更换 Web 端口后从零开始；Desktop 保存在稳定的 `dsh-app://app` origin 下，因此跨 app 重启保留。

## 限制

- 侧边栏的 inject 业务面是公开的账本读取，但不是文档化的跨插件 API；未来核心修改该业务面会让插件空转（可检测并输出日志，不会崩溃）。
- 打开的多个标签页之间不同步固定变化；下次绑定时以最后一次写入为准。

## 验证

1. 在侧边栏取消固定一个面板（悬停出现的固定按钮），或通过“更多”菜单操作。
2. 退出并重新打开 app：该面板保持取消固定，并仍可在“更多”中打开。
3. 重新固定它，重启后确认它重新显示。
4. 把存储值改成任何不符合 `{"unpinned":string[]}` 的 JSON：app 以全部固定启动且无报错。
5. 停用插件：行为回到核心的重启重置。

## 开发

`node --test tests/persistence.test.mjs` 基于槽账本、侧边栏 pin store 和 `localStorage` 的替身运行行为测试。

## 许可

MIT
