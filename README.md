<div align="center"><a name="readme-top"></a>

<img width="120" alt="dsh-cli-workbench" src="./assets/logo.png" />

# DSH CLI Workbench

**在 DeepSeek Harness 里用 Claude Code 和 Codex**

[![CI][ci-shield]][ci-link] [![License][license-shield]][license-link] ![DSH][dsh-shield] ![Node][node-shield]

[快速开始](#快速开始) · [功能](#功能) · [设置](#设置) · [模型来源](#模型来源) · [审批与停止](#审批与停止) · [接入其他 CLI](#接入其他-cli) · [已知限制](#已知限制) · [开发](#开发)

</div>

---

在输入框旁边选一个 CLI，就像选模型一样和它对话。工具调用、审批和改动摘要都走 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH）的原生界面。

插件只接两个 CLI：**Claude Code** 和 **Codex CLI**。它不下载 CLI、不处理登录，只把你机器上已经装好并登录的 CLI，通过 ACP（Agent Client Protocol）接到 DSH 上；CLI 的会话、模型、权限和计费都还是它自己的。

## 功能

| 功能 | 说明 |
| --- | --- |
| CLI 切换 | 输入框左侧的菜单，DeepSeek 与各 CLI 并列；只有在发第一条消息前能切 |
| 模型菜单 | 列出当前 CLI 真正可用的模型：厂商图标、倍率小字、推理等级，超过 4 项可搜索 |
| CLI 模式 | CLI 通过 ACP 自己报告的模式（例如 accept edits、plan），id 和名字原样使用 |
| 变更面板 | 右侧栏按已暂存 / 未暂存 / 未跟踪分组，可暂存、撤销、提交、推拉、切分支，点文件看行内 diff |
| Worktree | 左侧栏右键新建，可从新分支、已有分支或 PR 创建，收在项目下面的分组里 |
| 启动脚本 | 会话标题栏保存常用命令，按工作目录分别记住，点一下在单独终端标签里运行 |
| 文件和终端 | 文件右键「添加到对话」插入 `@路径`；标题栏终端按钮开关右侧栏终端 |
| 会话状态 | 会话列表里每个会话前是它选的 CLI 的图标，回合进行中多一个蓝点 |
| 设置页 | CLI 列表、CLI 与适配器、界面交互三个页签，插件加的界面交互可以逐项关掉 |
| 模型来源 | 每个 CLI 存多套「网关 + 密钥 + 模型」，像 cc-switch 一样切换，可测连通性 |
| 稳定性 | Windows `.cmd` 包装脚本解析、macOS 登录 shell 的 `PATH` 补全、失败原因（stderr / 退出码 / 缺少依赖）都会显示 |

<div align="right"><a href="#readme-top">返回顶部 ↑</a></div>

## 快速开始

需要 DSH `>=0.2.2-rc.1 <0.3.0`、Node `>=22`，以及已经装好并登录的 Claude Code / Codex CLI 和它们的 ACP 适配器。

安装（DSH 插件页搜索 `dsh-cli-workbench` 点「安装」，或者命令行）：

```sh
# 桌面版：先完全退出 DSH，用应用内置的 dsh 安装
"/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh" plugin --profile desktop add dsh-cli-workbench

# 命令行版（dsh web）
dsh plugin --profile web add dsh-cli-workbench
```

装完重启 DSH。从源码安装时先 `pnpm install && pnpm run build`，再在插件页填仓库的本地路径。

第一次使用：

1. 新建会话，点输入框旁的 CLI 菜单，选 Claude Code 或 Codex。
2. 设置 → **CLI 与适配器**：确认适配器命令和它要调用的 CLI 路径。适配器不在 PATH 上时可以点「下载适配器」，装到插件自己的目录；也可以直接把路径填进去。
3. 设置 → **模型**：新建一套网关（地址 / API Key / 模型），或者直接用从 CLI 配置里读出来的「当前配置」，点「测试」确认能连上。
4. 发消息。

> [!TIP]
> 适配器是 CLI 和 ACP 之间的翻译层，Claude Code 和 Codex 本身不会说 ACP：
> `npm i -g @agentclientprotocol/claude-agent-acp @agentclientprotocol/codex-acp`
> 适配器会调用你已经登录的 CLI，登录仍然在 CLI 里做。

<div align="right"><a href="#readme-top">返回顶部 ↑</a></div>

## 设置

入口在左侧栏底部的设置，排在「插件市场」后面。浏览器侧的偏好（CLI 顺序、功能开关）存在 localStorage；服务侧的路径和模型配置在 DSH 主目录里。

### CLI 列表

调整 CLI 切换菜单里的顺序和开关。DeepSeek 是内置提供方，始终保留；关掉的 CLI 不再出现在菜单里，行内标出「已关闭」。列出的 CLI 来自打开过的会话，第一次使用前先打开任一会话。

### CLI 与适配器

一个 CLI 一张卡片，三个块：

- **适配器**：ACP 适配器的命令或完整路径。检测到的命令只显示它解析出的绝对路径，点「更改」才出现输入框，改完点这一行的「保存」。没检测到时才出现输入框和「下载适配器」。
- **CLI**：适配器要调用的 CLI。Claude 走 `CLAUDE_CODE_EXECUTABLE`，Codex 走 `CODEX_PATH`。留空时用适配器自带的那份（设置页会显示它的完整路径）。
- **状态**：适配器找不到时标「未找到适配器」，卡片下出现「下载适配器」；下载装到 `~/.dsh/cli-workbench/adapters/<id>/`，不装到全局 npm，装完自动填好路径。

保存后对**新建会话**生效；已经启动的会话继续用它原来的进程。

### 界面交互

逐项关闭插件加的界面：右侧栏默认打开工作区文件、会话顶部的终端按钮、启动脚本。关掉后恢复 DSH 原样。

<div align="right"><a href="#readme-top">返回顶部 ↑</a></div>

## 模型来源

「模型」页签像 [cc-switch](https://github.com/farion1231/cc-switch)：每个 CLI 可以存多套配置，每套是「网关地址 + API Key + 模型」，点前面的单选按钮切换用哪套，新会话就用它。

- **第一次打开**会直接读 CLI 现有的配置，显示成一条「当前配置」：Claude 读 `~/.claude/settings.json` 的 `env`（`ANTHROPIC_BASE_URL`、`ANTHROPIC_AUTH_TOKEN`、`ANTHROPIC_DEFAULT_SONNET_MODEL`…），Codex 读 `~/.codex/config.toml`（`model_provider` 指向的 `[model_providers.*]` 里的 `base_url`、`experimental_bearer_token`，以及 `model`）。有存过的配置时以你存的为准。
- **写到哪里**：
  - Claude Code：进程环境变量，`ANTHROPIC_BASE_URL`、`ANTHROPIC_AUTH_TOKEN`，模型会写满 `ANTHROPIC_MODEL` 和 `ANTHROPIC_DEFAULT_SONNET/OPUS/HAIKU/FABLE_MODEL` 这一组（和 cc-switch 写进 `~/.claude/settings.json` 的变量一致），不改你的 `settings.json`。
  - Codex：直接改写 `~/.codex/config.toml` 的 `model`、`review_model`、`model_provider` 和 `[model_providers.custom]`（`base_url`、`experimental_bearer_token`、`wire_api`、`requires_openai_auth`），其它段落原样保留，改之前备份成 `config.toml.bak-cli-workbench`。尊重 `CODEX_HOME`。
- **测试**：每行的「测试」会 GET `<网关地址>/v1/models`（8 秒超时，带 Bearer 和 `x-api-key`），结果分四种：已连接且密钥可用、已连上但密钥被拒、已连上但路径不对（404）、连不上。只读请求，不消耗额度。

> [!NOTE]
> 密钥以**明文**存在 `~/.dsh/cli-workbench/agents.json`，Codex 的那份还会写进 `config.toml`。不想落盘就把密钥留给 CLI 自己的登录，只在这里填网关和模型。

<div align="right"><a href="#readme-top">返回顶部 ↑</a></div>

## 审批与停止

> [!WARNING]
> **DSH 的沙箱管不到 CLI。** CLI 自己决定哪些操作要询问，它放行的操作不会弹审批。要拦住操作，请配置 CLI 自己的权限。

| CLI | 写文件和执行命令 | 按停止 |
| --- | --- | --- |
| Claude Code | auto 模式不询问；手动模式走 DSH 审批卡片 | 命令结束；**放到后台的命令继续跑** |
| Codex CLI | 不询问，直接执行 | 回合结束；**已启动的命令继续跑** |

继续跑的后台命令在会话关闭时才结束。表中是默认配置下的实测结果，配置和版本不同可能不同。

让 Claude Code 先询问再执行（项目的 `.claude/settings.json`，直接用 `claude` 时同样生效）：

```json
{ "permissions": { "defaultMode": "default" } }
```

<div align="right"><a href="#readme-top">返回顶部 ↑</a></div>

## 接入其他 CLI

在 profile 的 `cordis.patch.yml` 里加一个 agent，它就会出现在 CLI 菜单里。这段 `config` 会整体替换默认配置，所以默认的两个也要写上：

```yaml
- id: cli-workbench
  name: dsh-cli-workbench
  config:
    agents:
      - { id: claude, name: Claude Code, command: claude-agent-acp, args: [] }
      - { id: codex, name: Codex CLI, command: codex-acp, args: [] }
      - { id: my-cli, name: My CLI, command: my-cli, args: [acp] }
```

只要 CLI 通过 ACP 通信，插件就不需要为它写代码。路径和模型也可以在设置页里改，不用动 YAML。

<div align="right"><a href="#readme-top">返回顶部 ↑</a></div>

## 数据与安全

| 位置 | 内容 |
| --- | --- |
| `~/.dsh/cli-workbench/agents.json` | 每个 CLI 的适配器 / CLI 路径、多套模型来源（含明文密钥） |
| `~/.dsh/cli-workbench/adapters/` | 「下载适配器」装到这里的 npm 包 |
| `~/.dsh/cli-workbench/models.json` | 模型列表缓存，启动时菜单先用它 |
| `~/.dsh/cli-workbench/model-probe` | 临时探测会话的工作目录，用完删除 |
| `~/.codex/config.toml` | Codex 的模型来源写在这里（先备份） |

- 插件不处理登录、不接触 token，沿用 CLI 已有的登录状态；各 CLI 的订阅账号能否在第三方工具里使用，以它们自己的条款为准。
- DSH 启动 CLI 时会去掉名字含 `KEY`、`PASSWORD`、`SECRET`、`TOKEN` 的环境变量，这类变量要写在 agent 配置的 `env` 里。
- CLI 在 DSH 沙箱之外运行，能用你当前的系统权限做任何事。

<div align="right"><a href="#readme-top">返回顶部 ↑</a></div>

## 已知限制

- 不支持 `/compact`、fork、回滚和运行中插话；运行中发的消息排队到这一轮结束。
- CLI 会话按 CLI 自己的原生模式运行，DSH 的权限预设只用于 DSH 自己的模型路由，两套互不转换。
- 只转发文本和你自己写的消息；图片和 DSH 写给模型的提醒不会发给 CLI。
- CLI 会话不显示 tok/s、token 用量和缓存命中：ACP 每轮只给一个累计用量，换算不成 DSH 的统计口径。
- DSH 的上下文压缩对 CLI 会话不生效，上下文由 CLI 自己管理。
- 每个打开的会话占一个 CLI 进程，会话关闭或 DSH 退出时才结束。
- 一条用户消息最多发给 CLI 一次，重试是关闭的（重发可能让它重复做事）。
- 失败的回合不会自动补发，需要重新发送。
- CLI 的错误原文会显示并进入会话日志，可能带路径等信息。
- 每次启动 DSH 后第一次用到某个 CLI，会短暂启动它询问模型；没选过的 CLI 不会被启动。

<div align="right"><a href="#readme-top">返回顶部 ↑</a></div>

## 工作原理

CLI 注册为 DSH 的模型提供方，不改 agent loop。一轮 CLI 回合跨越多个 DSH 步骤：每遇到工具调用就结束这一步，CLI 上报结果后下一步接着读。工具都由 CLI 自己执行，DSH 侧只通过 `cli_tool` 记录，不会把命令再执行一遍。

- 模型列表来自 ACP 的 `configOptions`，只在会话上报告，所以第一次选中某个 CLI 时插件会开一个临时会话询问，不发消息、不调用模型。
- 换模型在每轮开始前用 `session/set_config_option`。
- Windows 上 DSH 不经过命令行启动进程，插件按 `PATH` 和 `PATHEXT` 找到实际文件：`.exe` 直接跑，npm / pnpm 生成的 `.cmd` 读出脚本和解释器后用解释器启动。
- macOS 上从 Dock 打开的 DSH 只有系统默认 `PATH`，插件启动时向登录 shell 读一次，读到之前先补上常见目录。
- CLI 会话 ID 存在会话日志里，重启后优先 `session/resume` 接回。

<div align="right"><a href="#readme-top">返回顶部 ↑</a></div>

## 开发

```sh
pnpm check        # 全量门禁：格式、类型、lint、架构、死代码、类型覆盖率、测试覆盖率
pnpm build        # 改了 src/ 就跑，生成 lib/
pnpm size         # 改文件前先看体量；标为 SPLIT SOON 的先拆再改
pnpm test         # 单元和集成测试
pnpm run coverage
pnpm run typecheck
```

完成标准、架构边界和代码约定见 [AGENTS.md](AGENTS.md)：改了行为要在 `tests/` 补测试；改了 `src/client/` 的界面还要跑 `node e2e/fake-cli.mjs`，跑不了要明确说明，不要声称已验证。

<details>
<summary>端到端测试</summary>

驱动真实的 DSH Web 界面，全程隔离在 `/tmp` 并关闭遥测。需要一份已构建的 DSH 源码（没有 `.git` 时构建要加 `DSH_CLIENT_COMMIT_HASH=0000000`）：

```sh
export DSH_REPO=/path/to/deepseek-harness
export CHROMIUM_PATH=/path/to/chromium   # Playwright 自带版本不匹配时才需要

e2e/start-server.sh &             # 另开一个终端也可以
node e2e/fake-cli.mjs             # 脚本化的假 CLI，结果确定
node e2e/worktree.mjs             # 项目右键新建 Worktree
```

</details>

<details>
<summary>发版</summary>

推送 `v*` 标签才会发版，合并到 main 不会。[Release 工作流](.github/workflows/release.yml)会跑 `pnpm check`、发布到 npm、创建 GitHub Release；npm 用 Trusted Publishing 认这个仓库的 `release.yml`。

```sh
git checkout main && git pull
npm version patch -m "chore: release v%s"   # 修复 patch，新功能 minor，不兼容 major
git push --follow-tags
```

</details>

<div align="right"><a href="#readme-top">返回顶部 ↑</a></div>

## 协议

MIT。`src/stdio-transport.ts` 改编自 DSH 的 `subagent-acp`（同为 MIT），见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。ACP 行为依据[公开规范](https://agentclientprotocol.com/protocol/overview)和对真实 CLI 的抓包实现。Claude 与 Codex 的图标仅用于标识对应的 CLI。

<!-- LINK GROUP -->

[ci-shield]: https://img.shields.io/github/actions/workflow/status/Nu11Point3r/dsh-cli-workbench/ci.yml?branch=main&label=CI&labelColor=black&style=flat-square
[ci-link]: https://github.com/Nu11Point3r/dsh-cli-workbench/actions/workflows/ci.yml
[license-shield]: https://img.shields.io/github/license/Nu11Point3r/dsh-cli-workbench?color=white&labelColor=black&style=flat-square
[license-link]: ./LICENSE
[dsh-shield]: https://img.shields.io/badge/DSH-%3E%3D0.2.2--rc.1%20%3C0.3.0-4d6bfe?labelColor=black&style=flat-square
[node-shield]: https://img.shields.io/badge/Node-%3E%3D22-5fa04e?labelColor=black&style=flat-square