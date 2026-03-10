# AutoS NapCatQQ Bridge

一个可运行的桥接层，用来把 **NapCatQQ / OneBot** 的消息接进来，再转发给一个 **OpenClaw 兼容后端**（或任意你自己的聊天后端）。

## 目前已实现
- NapCat / OneBot HTTP webhook 入站
- QQ 私聊回复
- QQ 群聊回复
- 群聊仅在 `@机器人` 或命令前缀匹配时响应
- 简单白名单（用户 / 群）
- 可选 Token / Secret 校验
- 会话映射持久化（按 QQ 用户 / 群维持 sessionId）
- 可插拔后端：
  - `http-json`
  - `command`

## 为什么先做成“可插拔后端”
NapCat 这一半是标准化的；但 **OpenClaw 的本机可编程入口** 在不同部署里可能不完全一致。

所以这里先把桥接层做完整，把“转给谁拿回复”抽象成后端适配器。这样你可以先：
- 立刻接入一个 HTTP 聊天后端验证链路
- 再把 `http-json` 或 `command` 适配到你本机 OpenClaw 的实际接口

## 目录
- `src/server.js` — 主服务
- `.env.example` — 配置模板
- `data/sessions.json` — 自动生成，会话映射存储

## NapCat / OneBot 配置思路
把 NapCat 的事件上报（HTTP POST）指向：

`http://你的主机:8099/onebot/events`

如果启用了 token：
- 在 NapCat 侧配置 Access Token
- 在桥接层配置 `ONEBOT_ACCESS_TOKEN`

如果启用了签名 secret：
- 在 NapCat 侧配置 secret
- 在桥接层配置 `ONEBOT_SECRET`

## 启动
```bash
cd /root/.openclaw/workspace/AutoS
cp .env.example .env
# 按需修改 .env
node src/server.js
```

## 后端协议
### 1) http-json 模式
桥接层会 POST 到：
`BACKEND_URL`

请求体示例：
```json
{
  "sessionId": "qq:private:123456",
  "senderId": "123456",
  "chatType": "private",
  "groupId": null,
  "text": "你好",
  "isAt": false,
  "rawEvent": {}
}
```

你的后端返回：
```json
{
  "reply": "你好，有什么我可以帮你处理的？"
}
```

### 2) command 模式
桥接层会执行 `BACKEND_COMMAND`，并把上面的 JSON 通过 stdin 传入。
标准输出会被当成回复文本。

例如：
```bash
BACKEND_MODE=command
BACKEND_COMMAND=python3 ./scripts/mock_backend.py
```

## 群聊规则
- `REPLY_GROUP=true` 时才处理群消息
- `REQUIRE_AT_IN_GROUP=true` 时：
  - 必须 @机器人 才回复
  - 如果设置了 `COMMAND_PREFIX`，也可以用前缀触发

## OpenClaw 接入建议
你后面只需要补一个适配器，让它把桥接层送来的 JSON：
- 转成 OpenClaw 的一次会话输入
- 读取最终文本回复
- 返回 `{"reply":"..."}`

如果你愿意，下一步我可以继续把这里的 `http-json` 后端直接替换成 **OpenClaw 专用适配器**。
