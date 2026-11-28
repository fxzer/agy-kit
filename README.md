# agy-kit

Google Antigravity 2.x（macOS 桌面端）零依赖原生增强套件，集成了实时上下文/配额监控、使用统计看板、侧边栏效率增强、源头中文会话标题与原地撤回编辑。

## 插件效果

### 实时监控与原地撤回编辑

<table>
  <tr>
    <td width="46%" align="center">
      <img src="assets/hud-panel.png" alt="实时上下文与配额 HUD"><br>
      <sub>实时 HUD：上下文构成、双环配额、Top 5 分布与测速</sub>
    </td>
    <td width="54%" align="center">
      <img src="assets/inline-undo-capsule.png" alt="原地撤回编辑与底部双轨胶囊"><br>
      <sub>原地撤回编辑框与底栏双轨胶囊（跟随系统主题色）</sub>
    </td>
  </tr>
</table>

### 侧边栏增强（最近任务 & 折叠项目角标）

<img src="assets/sidebar-status.png" alt="侧边栏最近任务与折叠项目状态角标" width="320">

### 使用统计与功能设置

<table>
  <tr>
    <td width="50%" align="center">
      <img src="assets/usage-stats.png" alt="使用统计看板"><br>
      <sub>每日趋势与模型用量环图（随客户端主题色同步）</sub>
    </td>
    <td width="50%" align="center">
      <img src="assets/feature-settings.png" alt="功能模块开关页"><br>
      <sub>模块化独立开关（原生风格自适应主题）</sub>
    </td>
  </tr>
</table>

## 核心功能

- **底部双轨胶囊与实时 HUD**
  - 在输入框底栏原生嵌入实时生成速率（`tok/s`）、上下文占用条与模型配额条（`≤ 50%` 变橙、`≤ 20%` 变红预警）。
  - 点击胶囊展开 HUD 面板：展示五色上下文构成、Prompt 缓存命中率、多配额池（5h / 周限额，默认同心双环，支持在设置中切换为按窗口聚合进度条并持久保存）、Top 5 上下文占用分布（Treemap）以及首字延迟（TTFT）与平均速度。
  - 内置双阈值压缩检测（释放 `> 5,000` Tokens 且降幅 `>= 25%`）与自动退场，请求报错时保留上轮有效上下文。
- **客户端使用统计（Settings → AGY-KIT）**
  - 自动去重聚合本地客户端日志与实时采集用量，展示累计 Token、单日峰值、连续活跃天数、52 周热力图、7/30 天趋势曲线与模型占比环图。
- **侧边栏与编辑效率增强**
  - **最近任务（Recent）**：侧边栏顶部按「待处理 > 运行中 > 最近时间」快捷直达会话，支持标题栏右侧一键新建无项目对话（`+`）、悬停项目行一键在该项目下新建对话（`+`）、5/10 条切换与折叠。
  - **折叠项目角标**：在折叠项目文件夹上聚合显示待授权、运行中与已完成未读状态（跟随客户端系统主题色）。
  - **中文会话标题（源头补丁）**：执行 `node cli.js install` 时对本地 `language_server` 的 626 字节标题系统提示词做等长替换，让新会话首次生成标题即直接输出简体中文（保留专有名词与缩写，0 额外请求、不污染聊天上下文），并纳入备份校验与 `restore` 无损还原。
  - **原地撤回编辑**：可选开启（默认关闭），在消息旁确认后原地展开重编并重发；完全复用客户端原生的撤回与文件还原能力（变更预览、保留/撤回文件开关与附件恢复），插件自身不执行任何文件读写或回滚逻辑。
- **模块化功能开关**
  - 所有核心模块均可在 `Settings → AGY-KIT → 功能设置` 独立开关并跨重启持久化保存。

## 环境要求

- macOS + [Antigravity](https://antigravity.google/) 桌面客户端（`/Applications/Antigravity.app`，已适配至 `2.34.0`）
- Node.js 18+（零第三方依赖，无需 `npm install`）

## 安装与使用

### 1. 热挂载体验（免重启）

在 Antigravity 开启调试端口运行期间，直接热注入到当前窗口：

```bash
node cli.js live
# 或
npm run live
```

### 2. 持久安装与卸载（推荐日常使用）

操作前请先**完全退出 Antigravity**：

```bash
# 安装启动钩子、中文会话标题补丁、本地辅助服务并完成 macOS 重签名
node cli.js install   # 或 npm run install-kit

# 卸载并无损恢复安装前备份
node cli.js restore   # 或 npm run restore
```

> 若 Antigravity 客户端升级覆盖了 `app.asar` 与 `language_server`，完全退出客户端后直接重新执行 `node cli.js install` 即可重新注入（无需先运行 `restore`），历史统计与开关配置不会丢失。

### 3. 客户端无损升级（解决官方更新被拦截问题）

> **为什么需要此命令？**
> 
> 持久安装在修补 `language_server`（中文标题）和 `app.asar` 时，必须执行 macOS 本地代码重签（`codesign -s -`）。这会覆盖原有的 Google 官方 Developer ID 证书链，导致 macOS 原生自动更新（Squirrel.Mac）在安全校验时报错「`代码未能满足指定的代码要求`」并硬阻断更新（表现为客户端右上角更新按钮变成 Restart 后闪烁消失，无法自动就地升级）。

为彻底解决该死锁，套件提供了官方全自动接管升级方案：

```bash
# 检查官方是否有新版本发布
node cli.js check-update   # 或 npm run check-update

# 无损升级客户端并自动重装补丁（操作前需先完全退出 Antigravity）
node cli.js update         # 或 npm run update
```

- **全自动流程**：检测官方最新清单 → 优先复用本地已下载的官方安装包（免重复下载）或从官方源拉取原版 → 自动原子解压覆盖更新 → 自动重新应用中文标题与 UI 补丁并建立新版本基线备份。
- **强制重装**：若客户端被异常篡改需要强制拉取官方原版覆盖并重装，可追加 `--force`（`node cli.js update --force`）。

### 4. 状态检查与测试

```bash
node cli.js status    # 查看宿主路径、调试端口、持久安装与中文标题补丁状态
npm test              # 运行单元测试
```

## 目录结构

```text
agy-kit/
├── cli.js                    # CLI 入口（live / install / restore / update / status）
├── package.json
├── assets/                   # README 效果展示截图
├── src/
│   ├── client-updater.js     # 官方版本检查、下载与无损自动升级接管
│   ├── payload.js            # 底部胶囊、HUD 浮层与整体挂载调度
│   ├── quota-panel.js        # HUD 多配额池视图（同心双环 / 按窗口聚合进度条）
│   ├── telemetry.js          # RPC 遥测、配额解析与增量步骤采集
│   ├── session-insights.js   # 速度估算、双阈值压缩识别、Treemap 布局与异常分类
│   ├── reports-panel.js      # 使用统计看板（热力图 / 趋势图 / 模型环图）
│   ├── history-store.js      # 客户端历史用量扫描、去重与合并归档
│   ├── backend-service.js    # 本地 loopback 辅助服务（存储归档与配置）
│   ├── settings-panel.js     # Settings 入口与功能开关页
│   ├── settings-store.js     # 本地私有配置持久化
│   ├── inline-undo.js        # 原地撤回编辑与占位同步
│   ├── native-undo.js        # 原生撤回状态解析与回滚桥接
│   ├── folder-status.js      # 折叠项目状态聚合与角标渲染
│   ├── recent-section.js     # 侧边栏顶部「最近任务」区块
│   ├── persistence.js        # ASAR 持久注入、备份校验与 macOS 签名
│   ├── zh-title-patch.js     # language_server 标题提示词等长补丁（源头中文标题）
│   ├── asar-engine.js        # 原生 Node.js ASAR 解包/封包引擎
│   └── startup-hook.js       # 主进程冷启动事件驱动注入
└── test/                     # 基于 node:test 的单元测试套件
```

## 账号安全与风控说明

`agy-kit` 仅在客户端本地展示与统计已有数据，**不涉及任何易触发平台风控的操作**：

- **不碰鉴权与凭据**：不读取、拦截或修改 OAuth 登录态、Token、系统 Keychain 与 Cookie。
- **不改主对话协议**：不篡改主对话请求参数（如上下文上限、模型参数）；仅在持久安装时对本地 `language_server` 的 626 字节标题系统提示词做等长替换并保留原文件备份，可随时 `restore` 还原。
- **节制调用、遇错熔断**：
  - 配额接口跨分屏共享缓存，常规最小间隔 **3 分钟**、手动刷新 **15 秒**冷却；报错即进入 **10 至 30 分钟**指数退避（可在「功能设置」中随时关闭）。
  - 对话轨迹仅读取本地语言服务器，**空闲时 0 轮询**，遇 `401 / 403 / 429` 立即熔断 **10 分钟**。
  - 侧边栏状态与最近任务纯读前端内存，**0 网络请求**。
- **支持免改盘运行**：不希望改动客户端 `app.asar` / `language_server` 与本地自签名时，可仅使用 `node cli.js live` 热挂载（不含中文标题源头补丁）。

## 隐私与存储

- 本地辅助服务仅监听 `127.0.0.1` 随机端口，强制校验随机 Bearer Token 与本地客户端 `Origin`，不向任何外部第三方服务器联网。
- 归档与开关配置保存在 `~/.gemini/agy-kit/`（权限 `0600`），仅记录模型标识、时间戳与 Token 数值，不保存对话正文。
- 持久安装前自动创建带哈希校验的回滚备份，可随时通过 `node cli.js restore` 完整还原。

## License

MIT
