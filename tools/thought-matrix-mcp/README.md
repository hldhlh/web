# 思维矩阵 MCP

本机 Codex 可沿用 Auto Office 的 **stdio** 接法。远程 MCP 客户端可通过 **Streamable HTTP** 接入 Supabase Edge Function。两种入口共用同一套工具，并连接[线上思维矩阵网页](https://hldhlh.github.io/web/apps/thought-matrix/index.html)使用的共享白板。

## 本机接入

在仓库根目录用 Node.js 22+ 执行 `npm ci`。对通用 MCP 客户端使用以下配置，将路径和 Supabase 配置替换为本机实际值（URL 和公开 key 与网页的 `SUPABASE_URL` / `SUPABASE_KEY` 相同）：

```json
{
  "mcpServers": {
    "thought-matrix": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/web/tools/thought-matrix-mcp/index.mjs"],
      "env": {
        "THOUGHT_MATRIX_SUPABASE_URL": "https://YOUR_PROJECT.supabase.co",
        "THOUGHT_MATRIX_SUPABASE_ANON_KEY": "YOUR_PUBLISHABLE_OR_ANON_KEY",
        "THOUGHT_MATRIX_READ_ONLY": "false"
      }
    }
  }
}
```

Codex 将同样的 `command`、`args` 与 `env` 写到 `~/.codex/config.toml` 的 `[mcp_servers.thought-matrix]`。重载客户端后，读取 `thought-matrix://guide`，调用 `matrix_status`。只读模式为 `THOUGHT_MATRIX_READ_ONLY=true`，会拒绝所有写工具。请直接运行 `node`（`npm run mcp:matrix` 仅供终端调试，npm 的输出不是 MCP 协议消息）。

## 远程接入

服务地址为 `https://fmxddvjgkykuqwmasigo.supabase.co/functions/v1/thought-matrix-mcp`。请选择 **Streamable HTTP**，通过请求头 `Authorization: Bearer <令牌>` 认证，然后调用 `matrix_status`。通用环境中的客户端可以将令牌放入自己的密钥配置。当前本机的令牌保存在权限为 `0600` 的 `~/.codex/thought-matrix/remote-token`。

远程服务每次请求校验令牌，网页发布包中没有令牌。浏览器跨域调用只接受部署时指定的 GitHub Pages 来源，仍须提供令牌。远程入口支持 MCP JSON 响应，工具和资源与本机一致。

网页随 `main` 推送由 GitHub Pages 发布。HTTPS MCP 由 Supabase 单独部署。更新远程工具时，将本目录的 `edge.mjs`、`http.mjs`、`backend.mjs`、`model.mjs`、`server.mjs` 和 `deno.json` 连同以下入口部署为 `thought-matrix-mcp`：

```js
import { serveEdge } from "./edge.mjs";
serveEdge({ allowedOrigins: ["https://hldhlh.github.io"] });
```

端点由函数校验自己的 Bearer 令牌，部署参数为 `verify_jwt: false`。使用 32 字节随机数生成无填充的 base64url 令牌，并把其 SHA-256 十六进制摘要提供给 `THOUGHT_MATRIX_MCP_TOKEN_SHA256`。托管部署也可把摘要通过入口的 `tokenSha256` 参数注入。设置 `THOUGHT_MATRIX_READ_ONLY=true` 可把远程入口切换为只读。保留或替换既有摘要取决于是否要让原客户端继续连接。

## 全部工具

| 工具 | 输入 | 行为 |
| --- | --- | --- |
| `matrix_status` | 无 | 检查三张表可读性，返回节点/连线数量、视图是否保存、只读模式 |
| `matrix_snapshot` | 无 | 全量 JSON：`nodes`、`connections`、`view`，每行带 `version`；供备份、导出或整体分析 |
| `matrix_nodes_list` | `query?,offset?,limit?` | 分页查找节点，按文字做不区分大小写的子串搜索 |
| `matrix_node_get` | `id` | 获取单节点与版本 |
| `matrix_node_create` | `id,text,x,y,color?,bold?,italic?` | 创建节点 |
| `matrix_node_update` | `id,expectedVersion,changes` | 修改文字、坐标、颜色、加粗或斜体 |
| `matrix_connections_list` | `query?,nodeId?,offset?,limit?` | 分页搜索连线标签；`nodeId` 包含该节点的入边、出边 |
| `matrix_connection_get` | `id` | 获取连线方向、标签、颜色、版本 |
| `matrix_connection_create` | `id,from_id,to_id,label?,color?` | 创建有向连线，端点须存在，不允许自连或已有的同对节点连线 |
| `matrix_connection_update` | `id,expectedVersion,changes` | 修改标签或颜色，不改变端点 |
| `matrix_child_create` | `parentId,node,connectionId,label?,color?` | 在显式坐标建子节点并创建父→子连线；`node` 形同节点创建输入 |
| `matrix_layout_preview` | `ids,mode` | `left/top/horizontal/vertical` 对应左对齐、顶对齐、水平等距、垂直等距；返回可直接提交的 `operations` |
| `matrix_batch_preview` | `operations` | 预览新增或修改的前后差异，不写库 |
| `matrix_batch_apply` | `operations` | 重新校验并保存，首个运行期失败即停止，返回逐项结果 |
| `matrix_delete_preview` | `targets` | 预览影响的完整节点/连线列表，返回 `token` |
| `matrix_delete_apply` | `targets,token` | 复核相同范围后永久删除 |
| `matrix_view_get` | 无 | 读取共享画布的 `x/y/scale`，未保存时 `item:null` |
| `matrix_view_update` | `expectedVersion,changes` | 更新共享平移/缩放，比例 0.02–8；没有视图时用 `expectedVersion:null` 创建 |

浏览器主题、当前选区和最近编辑记录是本地或临时状态，不属于共享画布，不暴露接口。拖动由 `node_update` 的坐标更新表达；缩放、平移和居中可通过视图更新表达。节点与连线经数据库现有 Realtime 发布同步给网页。视图在网页重新加载时读取，不强制改变已打开页面的视野。

## 调用约定

- 坐标用画布空间的像素（非屏幕坐标），向右/向下为正；视图 `x/y` 是相对窗口中心的像素平移。颜色为 `c1`–`c9` 或兼容的 `orange/blue/purple/green/grey`；传 `null` 清除。文本按纯文本处理；节点不接受 HTML 标签或标记，以兼容仍未更新的网页客户端。
- 列表返回 `{items,total,offset,limit}`，默认 30 项、最多 100。单条查询直接返回带 `version` 的记录；新增/修改返回 `item`。更新先读，携带最新 `version` 作为 `expectedVersion`；发生 `CONFLICT` 时重新读取，不盲目覆盖。
- 创建时由调用方生成 UUID。网络异常时复用完全相同的 ID 与字段；如果记录仍与原请求一致会返回 `alreadyApplied:true`。ID 已被占用且当前内容不同则报 `IDEMPOTENCY_CONFLICT`，不能换 ID 盲目重发。已被删除的 ID 不保留历史收据。
- 批次 1–50 项，每条记录只能出现一次。在原工具输入上增加 `type`（`node_create/node_update/connection_create/connection_update`），先列新节点再列引用它的连线。预校验失败不写库；运行期失败可能部分提交。检查 `complete/results/notAttempted`，回读后只重做未提交项；子节点创建也用此规则。
- 删除的 `targets` 为 `{nodeIds?: string[], connectionIds?: string[], descendants?: boolean}`。默认只删选中的节点或连线，数据库会清掉被删节点的所有入边和出边。`descendants:true` 沿出边选择所有可达节点，包含被其他父节点引用的后代，循环图也会终止。先确认预览，再带原参数与 token 提交；提交前有其他改动会拒绝。它不是数据库级事务：逐条比较并删除，期间新增的关联边仍可能被数据库级联清理。失败时返回已确认删除的 ID 及 `failed`，回读后重新预览剩余范围。
- 批量、快照和连线预检查使用现有表，不获取数据库快照锁；并发会由行条件尽量检测。两个不同客户端同时向同一对端点插入不同 ID 的连线时，现有数据库没有唯一约束，不能保证全局去重。
- 模型只读写固定的三张表，不提供任意 SQL、URL、文件或权限管理。工具错误返回可读的 `code/message`，不输出密钥或后端原始响应。

## 权限模型

与 Auto Office 的店长会话不同，思维矩阵网页目前没有服务端账号校验；页面删除密码只是本地 UI 门槛。现有 Supabase 策略允许匿名项目 key 访问共享画布三张表。远程入口单独验证请求头中的 Bearer 令牌。现有数据库权限由 Supabase 策略控制。

## 验证

```sh
node --test tests/thought-matrix-mcp.test.mjs
npm test
npm run build
npm run check
```

测试使用隔离画布和 SDK 客户端，不会在真实白板创建或删除内容。
