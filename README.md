# dsh-session-purge

永久删除一个已归档会话，连同它在磁盘上的会话日志文件。

DeepSeek Harness 只提供「归档」，不提供「删除」：`@deepseek-ai/dsh-session-persistence-jsonl`
的文档写明会话文件会在持久化根目录下一直累积，直到被外部移除，而持久化 seam 没有删除接口。
这个插件把缺的那一步补上。

## 入口在哪

会话行 → `...` 菜单 → **归档会话**下方的独立分组里的「**永久删除会话**」。
入口通过宿主自己的 `ctx.contextMenus` 注册表贡献（和内置「归档会话」同一套机制），
所以位置、分隔线、危险色和键盘操作都由宿主菜单负责。

它**只对归档集里的会话出现**，所以请先归档。已归档的行在侧栏视图选项切到
「全部对话（显示已归档）」或「仅显示已归档」时可见。

点下去会在框架级浮层上打开确认框：列出日志目录、要删除的文件和总大小，
并提供一个默认不勾选的「同时删除子智能体会话」。确认按钮是「永久删除」。
取消、按 Esc、点遮罩都不会改动任何东西。删除成功后宿主会刷新会话列表，
那一行立即消失，并弹出一条提示说明删掉了几个日志文件、释放了多少空间。

## 删除什么

针对后端自己报告的会话目录（例如
`~/.dsh/sessions/--C-code-workspace-ai-test--/session-…/`），只删除 JSONL 后端自己的产物：

- 每一代日志：`session.jsonl`、`session.v1.jsonl`、`session.v4.jsonl.zstd`……
- `session.lock` 写锁标记。

目录只会在被删空后才用 `rmdir` 移除，所以目录里如果还有别的东西，目录会保留。
全程不做递归删除。

在这些文件之外还有几项「尽力而为」的清理，失败也不会把已完成的删除报成失败：

- 派生缓存行 `<home>/storages/session_projcache/sessions/<id>.json`；
- Workspace 注册表里的归档集、置顶集和有序会话归属，避免持久记录里一直留着一个不存在的会话；
- 子智能体后代会话（对话框里勾选时）：通过持久化头里的 `parentSession` 链找到。

清理不掉的东西会在对话框里逐条列出，而不是被当成删除成功糊弄过去——此时会话本身已经没了。

## 拒绝的情况

宿主会拒绝下列请求，并在对话框里给出本地化的原因：

- 会话不在归档集里（`session/not-archived`）；
- 会话被运行中的智能体占用，或某个子智能体还在跑（`session/live`）——先结束或先归档停止；
- 会话没有已落盘的日志（`session/not-found`）；
- 请求不是来自本机 owner peer（`purge/forbidden`）。

确认框打开前会先跑一次 `describe`，所以「要删什么」在**任何文件被删之前**就能看到；
日志目录读不出来也会在这一步暴露。重复删除一个已经不存在的会话会被说成
「这个会话的日志已经不在了」，而不是一个需要你去解码的错误。

## 安装

仓库根目录就是插件包根目录，可以直接当 bundle 装进 profile。三种方式：

1. **从 GitHub 装成 git 依赖**（推荐，profile 里记的是仓库地址，本地目录删了也不影响）：

   ```
   plugin_manager { action: "install_bundle", target: "github:wantoo123/dsh-session-purge" }
   ```

   装完 profile 的 `package.json` 里是
   `"dsh-session-purge": "github:wantoo123/dsh-session-purge"`，
   `dsh.profile.bundles` 里多一条 `dsh-session-purge`，重启后仍在。

2. **插件面板 → 添加插件**，选择本地 clone 下来的仓库根目录。

3. **本地链接安装**（开发时用）：`install_bundle` 的 target 传本地目录，profile 里记成 `link:`。

> Windows 上从 `link:` 切换成 git 依赖时，如果旧链接还被运行中的进程占用，pnpm 会报
> `EPERM ... rename 'dsh-session-purge_tmp_...' -> 'dsh-session-purge'`。
> 先删掉残留的 `node_modules/dsh-session-purge` 链接（`cmd /c rmdir` 只删链接，不会动原目录）再装。

> 锁文件会把 git 依赖钉在某个具体提交上；想升到仓库里的新提交，重新装一次即可。

## 配置

Host 这一行接受可选的 `config`，字段都可省，默认就是上面的行为：

```yaml
- insert:
    - id: session-purge
      name: 'dsh-session-purge'
      config:
        requireArchived: true    # 拒绝归档集之外的会话
        deleteSubagents: true    # 在对话框里提供子智能体后代
        cleanDerivedCache: true  # 一并删除派生缓存行
```

## 限制

- 删除是立即且最终的。没有回收站，没有撤销，插件也无法恢复它删掉的东西。
- 它删的是日志；`~/.dsh/attachments` 里的附件是按内容寻址的，可能仍被其他会话引用，这里不动。
- 指向这个会话的定时任务会保留记录；投递到不存在的会话，结果和投递到已归档会话一样会失败。
- 它只认得 JSONL 后端的每会话产物。换持久化后端、或不是 `<root>/<project>/<session>` 这种布局的部署会被拒绝，而不是猜着删。
- 子智能体的行是独立会话：父会话删除时没勾选，它们会保留下来成为自己的行。
- 界面文案目前只有中英两套，其他语言回退到英文。
- 这个操作按设计只给用户用，没有任何 agent 工具能触发删除。

## 结构

| 文件 | 职责 |
|---|---|
| `index.js` | Host half：私有 HTTP 路由、`describe`/`delete`、磁盘删除与注册表清理 |
| `client.js` | Client half：`ctx.contextMenus` 菜单项、`shell.overlay` 确认框、宿主 toast 反馈 |
| `cordis.patch.yml` | bundle patch：插入 `session-purge` 这一行 |
| `locale/en.json`、`locale/zh.json` | 插件列表里的标题与说明 |
| `icon.svg` | 插件图标 |

Host 与 Client 之间的通道：Host 用 `webServer.register` 注册 `/dsh-session-purge` 前缀路由，
复用 `connection.admit` 完成 Host/Origin 校验与浏览器认证，并只接受 owner principal；
请求/响应体就是 Connection 的 `client-request` / `server-response` 信封，
所以 Client 侧可以直接用 `ctx.connection.rpc.call`。
