# Pippali MCP：从 AI 对话导入剧本和资源

用途：让支持本地 stdio MCP 的 AI 客户端，把已经写好的剧本或已生成的文件传入 Pippali AI。无需开通生成模型。导入不会触发生成、确认费用或发布视频。

## 启动与连接

需要 Node.js 24+，并先启动 Pippali 网页服务。首次安装：

```sh
npm ci --prefix mcp
node mcp/setup.mjs
docker compose up -d --build web
```

初始化命令创建：

- `.pippali-mcp.env`：随机接入令牌、应用地址和允许导入的目录。权限 0600，Git 和 Docker 构建均忽略；不要提交或分享此文件。
- `mcp.local.json`：可加入 AI 客户端的 `mcpServers` 配置，使用本机 Node 绝对路径，启动真正的 `mcp/server.mjs`。配置中只有文件路径，没有令牌。
- `mcp-inbox/`：默认允许读取的文件夹，Git 忽略。把要导入的图片、声音、视频或文档放进这里。

可先执行只读连通检查（不会导入测试素材）：

```sh
node --env-file=.pippali-mcp.env mcp/check.mjs
```

将 `mcp.local.json` 中的 `pippali` 配置合并到客户端的 MCP 设置中，保留已有服务器，然后重载客户端。不同客户端可能使用不同配置入口；这里提供标准 JSON 示例，不会自动改写客户端配置。调用 `pippali_status` 检查连接，再调用 `pippali_list_projects` 取得目标项目编号。

若网页使用其他端口，修改 `.pippali-mcp.env` 的 `PIPPALI_URL`；远程地址须为 HTTPS。修改令牌后重启网页和 MCP 客户端。增加文件目录时修改 `PIPPALI_IMPORT_ROOTS`，使用系统路径分隔符（macOS / Linux 为 `:`，Windows 为 `;`）。只允许列出的目录及其子目录，路径穿越和指向目录外的符号链接会被拒绝。

本机直接运行 Next.js 时，需要显式传入同一环境文件：

```sh
cd web
node --env-file=../.pippali-mcp.env node_modules/next/dist/bin/next dev --hostname 127.0.0.1
```

这是**本地 stdio MCP 服务**：AI 客户端启动 Node 子进程，MCP 消息通过标准输入输出传输。`/api/integrations/mcp` 是受令牌保护的内部 HTTP 接入桥，供子进程调用，不是可直接填写为远程 MCP URL 的 Streamable HTTP 端点。浏览器端无需持有令牌。

## 工具

| 工具 | 用途 |
| --- | --- |
| `pippali_status` | 检查应用与接入凭据 |
| `pippali_list_projects` | 列出已有项目及类型 |
| `pippali_list_assets` | 按项目、类型、文件名搜索，支持 `before` 翻页 |
| `pippali_import_script` | 将正文存为 Markdown 素材，同时建立可编辑、可拆分镜的项目剧本 |
| `pippali_import_asset` | 用允许目录内的 `file_path` 或 `content_base64` 导入资源 |
| `pippali_get_import` | 查询导入回执、素材与剧本入口 |

剧本导入示例参数（项目编号须替换为实际值）：

```json
{
  "project_id": "0123456789abcdef0123456789abcdef",
  "title": "小狗回家",
  "content": "# 小狗回家\n\n## 门口\n小狗走进亮着灯的家。\n旁白：回家真好。",
  "duration_seconds": 8,
  "tags": ["AI 剧本"],
  "source_note": "在 AI 对话中完成的剧本"
}
```

可以对 AI 说：

> 列出 Pippali 项目，把刚写好的剧本导入我选定的项目，保留正文，计划时长 30 秒，标签是“创作初稿”；再把 mcp-inbox 中我指定的分镜图也收录到同一项目。完成后给出入库结果。

## 导入规则

- 剧本必须关联 `video` / `mixed` 项目，标题 1–120 字，正文最多 80000 字，计划时长为 5–60 秒整数。接收外部已完成的 Markdown / 文本正文，不要求通过模型生成，也不会伪造模型用量或生成账单。
- 图片支持 PNG / JPG / JPEG，音频支持 WAV / MP3 / M4A，视频支持 MP4，文档支持 UTF-8 MD / TXT / JSON。媒体最多 32 MiB，文档最多 1 MiB。资源沿用素材库的扩展名 / 文件头检查；完整媒体解码校验仍在后续制作阶段完成。
- 普通 MD 文件以文档入库；想继续“编辑剧本 → 拆分镜”时请使用 `pippali_import_script`。
- 文件路径在 **MCP 子进程所在机器** 上。云端 AI 如不能访问本机文件，可将内容作为 Base64 传入；大消息还受客户端自身消息大小限制。不会从任意 URL 下载文件。
- 每次导入可提供 `request_key`（32 位十六进制）。省略时 MCP 根据内容计算稳定编号。重复 / 并发调用同一个内容返回同一回执；同编号不同内容返回冲突。刻意另建一次导入时提供新编号。
- 相同字节的文件复用已有素材、原文件名 / 分类 / 标签不被悄悄覆盖；回执记录本次提交的名称、来源说明和项目。改变标签可在素材库中明确编辑。
- 剧本导入同时保存不可变原始文件与首个剧本版本。之后在网页修改会新增版本，原始文件和导入来源保留。详情页提供“编辑导入剧本 / 拆分镜”链接。
- 素材、项目关联、剧本、版本和回执使用同一数据库事务；失败会回滚，已搬入的本次新文件也会清理。回执不返回密钥或服务器磁盘路径。
- 服务令牌只允许列出项目 / 素材和执行上述导入，不提供模型密钥查询、生成 / 审核 / 删除 / 发布等 MCP 工具。令牌持有者能读写当前工作室允许的素材，请只提供给你信任的 AI 客户端。

## 验证

```sh
cd web && npm ci && npm run build -- --webpack
cd .. && npm ci --prefix mcp && npm test --prefix mcp
```

测试以官方 MCP SDK 客户端启动 stdio 服务，并连接隔离的临时 Pippali 实例，验证工具发现、认证、文件路径范围、文字和媒体入库、重复提交、来源与版本、分页及事务回滚。不会向正式素材库写测试文件，也不调用真实生成服务。

协议与 SDK：[MCP stdio 规范](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports)、[官方 TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk)。
