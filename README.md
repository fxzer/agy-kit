# agy-kit

Google Antigravity 2.x（macOS 桌面端）零依赖原生增强套件，集成了顶部状态胶囊、实时上下文/配额与满额估算监控、调用明细与使用统计看板、侧边栏效率增强、源头中文会话标题与原地撤回编辑。

## 插件效果

### 实时监控与原地撤回编辑

<table>
  <tr>
    <td width="46%" align="center">
      <img src="assets/hud-panel.png" alt="实时上下文与配额 HUD"><br>
      <sub>实时 HUD：上下文构成、分窗口配额进度条、Top 5 分布与测速</sub>
    </td>
    <td width="54%" align="center">
      <img src="assets/inline-undo-capsule.png" alt="原地撤回编辑与状态胶囊"><br>
      <sub>原地撤回编辑框与状态胶囊（跟随系统主题色）</sub>
    </td>
  </tr>
</table>

### 侧边栏增强（最近任务 & 折叠项目角标）

<img src="assets/sidebar-status.png" alt="侧边栏最近任务与折叠项目状态角标" width="320">

### 使用统计与偏好设置

<table>
  <tr>
    <td width="50%" align="center">
      <img src="assets/usage-stats.png" alt="使用统计看板"><br>
      <sub>每日趋势与模型用量环图（随客户端主题色同步）</sub>
    </td>
    <td width="50%" align="center">
      <img src="assets/feature-settings.png" alt="功能模块开关页"><br>
      <sub>HUD 偏好设置开关页（原生风格自适应主题）</sub>
    </td>
  </tr>
</table>

## 核心功能

- **顶部状态胶囊与四标签 HUD 面板**
  - 在客户端顶部标题栏原生嵌入双轨状态胶囊，实时显示生成速率（`tok/s`）、上下文占用条与模型配额条（`≤ 50%` 变橙、`≤ 20%` 变红预警）。
  - 点击胶囊展开 4 标签 HUD：
    - **实时监控**：展示输出速度、首字延迟（TTFT）、Prompt 缓存命中率（含本会话缓存节省金额 `省 $X`）、会话累计（含等效消费 `≈$X`）、细粒度上下文构成（区分 MCP / Skill / Rules 等来源）、分窗口配额进度条（`5h` / `周限`）、当前配额池满额速览与 Top 5 上下文分布（Treemap）；内置双阈值压缩检测（释放 `> 5,000` Tokens 且降幅 `>= 25%`）与自动退场，请求报错时保留上轮有效上下文。
    - **调用明细**：支持 `按步` / `按模型` 视图切换、异常诊断筛选（降速 / 高首字 / 低缓存 / 压缩步）、按最新/最慢/高耗排序、逐轮分阶段耗时以及等效 API 费用与缓存节省明细。
    - **用量统计（用量总览 & 满额估算）**：
      - **用量总览**：自动去重聚合本地客户端日志与实时采集用量，支持 `今日 / 7天 / 30天 / 全部` 筛选、累计用量/单日峰值/活跃天数/连续天数、24/52 周热力图与趋势曲线、模型/项目/会话分布排行；支持 `按模型 | 按思考档` 粒度切换与等效费用核算，可一键复制 Markdown 汇总。
      - **满额估算**：结合同构模型定价目录（输入/输出/缓存分离计价、时效区间、`>200K` 长上下文阶梯价、Orchestrator 归池与本地 `pricing-overrides.json` 覆写），按 `实耗 ÷ 已用比例`（保留 1 位小数余量）推算各配额池 `100%` 满额 API 价值（`$`）及满额/净新 Token；内置四级样本守卫（`0%` 未启动、`1% 至 4%` 暂不算、`5% 至 14%` 粗略参考、`>= 15%` 稳定记录基线），展开卡片「明细」可就地查看本轮模型贡献、高耗会话归因（Top 会话）与近期同池历史基线降额对比，支持简明口径说明与一键复制 Markdown 估值表。
    - **偏好设置**：所有核心模块均可在 HUD 末标签「偏好设置」独立开关并跨重启持久化保存。
- **内置终端 Nerd Font 与字号增强**
  - 本地零依赖扫描已安装字体（Nerd Font / 等宽字体优先），在 HUD「偏好设置」提供带实时预览（`  ❯`）的可模糊搜索下拉选择器、字号切换（`12px` 至 `15px`）及自定义字体栈输入。
  - 运行时直接热更新内置终端字体并重算行列同步至后端 PTY，防止光标漂移；关闭开关即无损还原默认字体。

## 环境要求

- macOS + [Antigravity](https://antigravity.google/) 桌面客户端（`/Applications/Antigravity.app`，已适配至 `2.41.1`，兼容 `http://` 与 `https://` 本地 Hub 来源）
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
│   ├── client-updater.js       # 官方版本检查、下载与无损自动升级接管
│   ├── payload.js              # 顶栏状态胶囊、四标签 HUD 浮层与整体挂载调度
│   ├── config-style.js         # 原生自适应主题样式与模块化本地配置桥接
│   ├── quota-panel.js          # HUD 多配额池视图（按窗口聚合进度条）
│   ├── pricing-catalog.js      # 同构模型定价目录、时效区间、长上下文阶梯与思考档解析
│   ├── quota-estimator.js      # 分池 5h/周限额满额估算、四级守卫、历史基线与会话归因
│   ├── quota-estimate-panel.js # 满额估算卡片、高耗会话与模型明细下钻面板
│   ├── calls-panel.js          # HUD 调用明细面板（按步/按模型、诊断筛选与费用核算）
│   ├── telemetry.js            # RPC 遥测、配额解析、实时费用与增量步骤采集
│   ├── session-insights.js     # 速度估算、双阈值压缩识别、Treemap 布局与异常分类
│   ├── reports-panel.js        # 使用统计看板（用量总览 / 满额估算 / 按思考档切换）
│   ├── usage-summary.js        # 用量统计聚合、缩写格式化与思考档分组辅助
│   ├── history-store.js        # 客户端历史用量扫描、按日索引、去重与合并归档
│   ├── backend-service.js      # 本地 loopback 辅助服务（归档、配额估算、字体扫描与配置存储）
│   ├── font-catalog.js         # 零依赖本机 TTF/OTF/TTC 字体族名扫描与分类排序
│   ├── bridge-client.js        # 前端桥接客户端（鉴权调用本地辅助服务）
│   ├── settings-store.js       # 本地私有配置持久化
│   ├── inline-undo.js          # 原地撤回编辑与占位同步
│   ├── native-undo.js          # 原生撤回状态解析与回滚桥接
│   ├── folder-status.js        # 折叠项目状态聚合与角标渲染
│   ├── recent-section.js       # 侧边栏顶部「最近任务」区块
│   ├── terminal-font.js        # 内置终端 Nerd Font 热更新、行列重算与无损还原
│   ├── terminal-font-picker.js # Portal 模糊搜索字体下拉选择器与样本预览
│   ├── persistence.js          # ASAR 持久注入、备份校验与 macOS 签名
│   ├── zh-title-patch.js       # language_server 标题提示词等长补丁（源头中文标题）
│   ├── asar-engine.js          # 原生 Node.js ASAR 解包/封包引擎
│   ├── renderer-source.js      # 渲染层单文件模块化捆绑与全局命名空间清理
│   └── startup-hook.js         # 主进程冷启动事件驱动注入
└── test/                     # 基于 node:test 的单元测试套件
```

## 账号安全与风控说明

`agy-kit` 仅在客户端本地展示与统计已有数据，**不涉及任何易触发平台风控的操作**：

- **不碰鉴权与凭据**：不读取、拦截或修改 OAuth 登录态、Token、系统 Keychain 与 Cookie。
- **不改主对话协议**：不篡改主对话请求参数（如上下文上限、模型参数）；仅在持久安装时对本地 `language_server` 的 626 字节标题系统提示词做等长替换并保留原文件备份，可随时 `restore` 还原（注：`2.41.1+` 中走云端 `cloudproxy` 生成标题的会话不经过本地 `language_server`）。
- **节制调用、遇错熔断**：
  - 配额接口跨分屏共享缓存，常规最小间隔 **3 分钟**、手动刷新 **15 秒**冷却；报错即进入 **10 至 30 分钟**指数退避（可在「偏好设置」中随时关闭）。
  - 对话轨迹仅读取本地语言服务器，**空闲时 0 轮询**，遇 `401 / 403 / 429` 立即熔断 **10 分钟**。
  - 侧边栏状态与最近任务纯读前端内存，**0 网络请求**。
- **支持免改盘运行**：不希望改动客户端 `app.asar` / `language_server` 与本地自签名时，可仅使用 `node cli.js live` 热挂载（不含中文标题源头补丁）。

## 隐私与存储

- 本地辅助服务仅监听 `127.0.0.1` 随机端口，强制校验随机 Bearer Token 与本地客户端 `Origin`，不向任何外部第三方服务器联网。
- 归档、满额估算基线快照（`quota-history.json`）与开关配置保存在 `~/.gemini/agy-kit/`（权限 `0600`），仅记录模型标识、时间戳、Token 与费用数值，不保存对话正文；支持可选 `pricing-overrides.json` 自定义模型费率。
- 持久安装前自动创建带哈希校验的回滚备份，可随时通过 `node cli.js restore` 完整还原。

## License

MIT
