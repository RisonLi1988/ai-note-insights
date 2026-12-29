# AI 笔记洞察（AI Note Insights）

Obsidian 插件：接入自定义 AI 模型，结合知识库内容对当前笔记做三项深度分析。

## 功能

1. **语义相关笔记**：AI 通读库中候选笔记正文，按核心思想与内容主题（而非标题或双链）找出最相关的笔记，并给出每篇的核心思想、关联说明与相关度。
2. **一句话总结**：提炼当前笔记的核心思想。
3. **观点变迁**：结合相关笔记的创建时间（优先 frontmatter 的 `created` / `date` / `createdAt` / `创建时间`，否则用文件 `ctime`），分析早期相关笔记的观点、当前笔记是否延续或改变了这些观点，以及观念如何演变。

内部分析顺序为：先找语义相关笔记，再总结当前笔记，最后以相关笔记的时间线为依据分析观点变迁。侧边栏展示顺序为：**一句话总结 → 观点变迁 → 相关笔记**；观点变迁以竖向时间轴呈现，最上方为当前笔记（年月日 + 一句话观点），向下依次是更早的相关笔记。结果可点击跳转、悬停预览，并支持一键复制为 Markdown。

## 接入自定义模型

支持任意 OpenAI Chat Completions 兼容服务，在设置中填写：

- **API 地址**：如 `https://api.openai.com/v1`、`https://api.deepseek.com/v1`、`http://localhost:11434/v1`（Ollama）
- **API Key**：云端服务必填，本地模型可留空
- **模型名称**：如 `gpt-4o-mini`、`deepseek-chat`、`qwen2.5:7b`

设置页提供「测试连接」按钮。为避免切换笔记时意外消耗 token，默认**关闭**自动分析，需要时点击「分析」或执行命令 `分析当前笔记`；自动分析开关仅位于插件设置页的「打开笔记时自动分析」，开启后打开笔记即自动分析，关闭则必须手动点击「分析」。分析结果按当前笔记与入选候选笔记的修改时间及模型配置缓存，改动无关笔记不会导致缓存失效；如需强制重算可使用命令「清除 AI 洞察缓存」。

## 性能与节省 Token

为适配大型笔记库，插件会在库内维护**持久化索引**（`.obsidian/plugins/ai-note-insights/index/`，一篇笔记对应一个 JSON 文件，随笔记库同步，多设备共享、避免重复索引）：

- 笔记新建/修改时防抖更新索引，删除或重命名时同步删除/重建对应索引；分析时自动清理原笔记已不存在的残留索引。
- 索引包含标题、创建日期、标签、双链、标题层级、正文片段（最多 2000 字）与可选的语义向量，全部在本地计算，不消耗 token。
- **第一步：混合本地检索（不消耗 token）**：结合 BM25 词汇重合度、标签/双链重合、语义向量相似度与时间分层，从全库索引中选出候选（默认 20 篇，可在设置中调整）。
- **第二步：AI 精排（最多两次调用）**：只对入选候选读取最多 1200 字正文，「一句话总结」与「语义相关笔记」合并为一次请求，再对相关笔记发一次观点变迁请求。
- 未配置 Embeddings 时自动退回纯本地关键词/标签/双链检索；新增笔记未被索引命中时，可用命令「重建 AI 洞察索引」或「清除 AI 洞察缓存」刷新。

### 可选：启用本地 Ollama 语义索引

配置 Embeddings 后，跨设备只需在一端生成向量，另一端直接复用索引即可语义检索，手机端无需重复计算。

1. 安装 Ollama：macOS 从 https://ollama.com/download 下载安装，或 `brew install ollama`；Windows/Linux 见官网。安装后运行 `ollama serve`（桌面版通常自动启动）。
2. 下载嵌入模型：`ollama pull nomic-embed-text`（约 274MB，轻量）或 `ollama pull bge-m3`（约 1.2GB，中文语义更准）。
3. 验证服务：`curl http://localhost:11434/v1/embeddings -H "Content-Type: application/json" -d '{"model":"nomic-embed-text","input":"测试"}'`。
4. 插件设置 →「语义索引」：Embeddings 地址填 `http://localhost:11434/v1`，模型填 `nomic-embed-text`（或 `bge-m3`），Key 留空。也可使用 OpenAI `https://api.openai.com/v1` + `text-embedding-3-small` 并填写 Key。

首次启用会在后台分批为全库生成向量，不阻塞分析；向量以整数量化存储以减小同步体积。更换嵌入模型后点击「重建索引」即可刷新。

> 注意：笔记正文会发送到你配置的 AI / Embeddings API 地址；API Key 以明文保存在 Obsidian 插件配置 `data.json` 中。

## 安装

将 `main.js`、`manifest.json`、`styles.css` 复制到 `<你的库>/.obsidian/plugins/ai-note-insights/`，重启 Obsidian 后在「设置 → 第三方插件」启用。

## 开发

```bash
npm install
npm run dev     # 监听源码自动构建
npm run build   # 类型检查 + 生产构建
npm test        # 运行单元测试
```
