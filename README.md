# Milo-s-PK

这是一个已打包的 Node.js/Fastify 服务，内置网页管理端、网盘接口和视频源适配器。

## 启动

需要 Node.js 18 或更新版本。在仓库目录运行：

```bash
npm start
```

默认监听 `127.0.0.1:9988`。管理页：`http://127.0.0.1:9988/website/`；健康检查：`http://127.0.0.1:9988/check`。可用 `DEV_HTTP_PORT` 改端口，例如 `DEV_HTTP_PORT=10088 npm start`。

作为宿主应用的内嵌 Node 模块时，宿主应调用导出的 `start(config)`，退出时调用 `stop()`；本仓库的 `node index.js` 则使用 `index.config.js` 中的默认配置独立启动。

## 视频源格式

内置适配器分两类：

- `t4`：标准 JSON 采集 API。首页读取分类，分类/详情/搜索/播放分别按 T4 参数请求。
- `cms`：CMS API。分类用 `ac=class`，列表/详情/搜索按 CMS 参数请求，播放直接返回条目中的播放地址。
- 内置 Internet Archive 目录：提供默片、30–50 年代经典电影、经典电视、科幻恐怖和经典长片五个目录；仅查询带有许可信息的条目，并只列出存在公开视频文件的项目。

直接的 `.js`/`.txt` 扩展脚本不是 T4 JSON API；要使用这类脚本，需按宿主支持的 NodeJS/CatJS 插件协议实现独立适配器，并导出源元数据和 `api` 路由。仅把脚本 URL 放入 `t4.list` 不会执行脚本。

## 故障定位

- `node index.js` 立即退出：检查 Node 版本和启动日志；本版本通过 `start(config)` 导出和直接启动入口运行。
- 服务已启动但某个源为空：用 `/check` 确认服务状态，再检查该源是否匹配 T4 或 CMS 协议、上游接口是否可达。
