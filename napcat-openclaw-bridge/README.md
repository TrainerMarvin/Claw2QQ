# NapCatQQ ↔ OpenClaw Bridge

一个可落地的 QQ 桥接层骨架：

- 接收 **NapCatQQ / OneBot 11** 入站事件
- 只处理 **私聊** 或 **群聊 @机器人** 的消息
- 维护 QQ 会话到后端会话的映射
- 调用一个**可插拔后端**（HTTP JSON 或命令行适配器）
- 把回复发回 NapCatQQ

## 当前定位

这个桥接层已经把 **QQ 通道侧** 的关键逻辑做好了：

- OneBot 11 webhook 接收
- 签名校验（可选）
- 去重
- @ 过滤
- 文本提取
- QQ 会话键生成
- 回复回发
- 简单持久化

**OpenClaw 端不做拍脑袋绑定。**
我这里把后端做成可插拔，是因为当前环境里没有稳定确认到一个公开、固定、可直接依赖的 `openclaw` 外部调用 API/CLI 约定；直接硬写会有较大概率写错。

所以你有两种接法：

### 方案 A：HTTP JSON 后端
桥接层把消息 POST 到你自己的后端：

```json
{
  "sessionId": "qq:private:123456",
  "userId": "123456",
  "chatType": "private",
  "text": "你好",
  "event": { "...": "原始 OneBot 事件" }
}
```

后端返回：

```json
{
  "reply": "你好，我在。"
}
```

### 方案 B：命令行后端
桥接层把同样的 JSON 写入某个命令的 stdin，读取 stdout 作为回复。

适合你后面自己包一个 OpenClaw 适配脚本。

---

## 目录结构

```text
napcat-openclaw-bridge/
  package.json
  README.md
  src/
    server.mjs
    mock-backend.mjs
  config/
    config.example.json
  data/
    .gitkeep
```

---

## 快速启动

### 1) 复制配置

```bash
cd /root/.openclaw/workspace/AutoS/napcat-openclaw-bridge
mkdir -p data config
cp config/config.example.json config/config.json
```

### 2) 启动一个测试后端（可选）

```bash
npm run mock-backend
```

默认监听：`http://127.0.0.1:8788/reply`

### 3) 启动桥接层

```bash
npm start
```

默认监听：`http://0.0.0.0:8092/onebot/event`

### 4) 在 NapCatQQ / OneBot 里配置反向 HTTP 上报

把事件上报地址指向：

```text
http://<你的主机IP>:8092/onebot/event
```

如果你启用了 OneBot secret，则同时在 `config.json` 里填上相同的 `onebot.secret`。

---

## 配置说明

见 `config/config.example.json`。

关键项：

- `bridge.listenHost` / `bridge.listenPort`
- `onebot.secret`
- `qq.selfId`：机器人自己的 QQ 号（用于群聊 @ 过滤）
- `qq.allowPrivate`
- `qq.allowGroup`
- `qq.allowedGroups`
- `reply.maxChars`
- `backend.type`
  - `http-json`
  - `command`

---

## 后端适配建议

如果你要真正接到 OpenClaw，会建议做一个很薄的后端适配器：

- 输入：桥接层发来的 JSON
- 输出：`{ reply: "..." }`
- 这个适配器里再调用你确认可用的 OpenClaw 接口

这样桥接层和 OpenClaw 逻辑解耦，后面替换也简单。

---

## 群聊策略

默认策略：

- 私聊：直接响应
- 群聊：**必须 @机器人** 才响应

这能避免刷屏，也更接近真实机器人使用方式。

---

## 安全建议

- 强烈建议配置 `onebot.secret`
- 先只开私聊或白名单群
- 生产环境前面建议再挂一层反向代理
- 给桥接层所在主机做来源 IP 限制
- 不要把所有 QQ 群都开放进来

---

## 已实现 / 未实现

### 已实现
- 通道层
- 事件过滤
- 文本提取
- 简易会话映射
- 回发
- 去重
- 签名校验
- HTTP/命令双后端

### 未实现（可继续加）
- 图片/语音/文件消息支持
- 富文本段落回传
- 更复杂的权限系统
- 群会话上下文隔离策略
- OpenClaw 专用适配器（待你确认实际调用接口后再接）

---

## 下一步

如果你要，我下一步可以继续帮你补：

1. **OpenClaw 专用适配器**（前提是确认你的实际调用入口）
2. **systemd 服务文件**
3. **Dockerfile / docker-compose**
4. **NapCatQQ 配置样例**
5. **群聊会话隔离策略**（按人隔离 / 按群共享）
