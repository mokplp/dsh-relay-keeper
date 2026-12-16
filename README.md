# 中转站管家 Relay Keeper (dsh-relay-keeper)

> **开发中（0.1.0 内部版）**：九种面板尚未全部真实验证（目前 New API、
> Sub2API 识别经真实站点验证，其余为夹具/文档级），暂未发布到 npm
> 和插件市场。验证状态见 [docs/verification.md](docs/verification.md)。

DeepSeek Harness 插件：多中转站统一管理。添加任意网址，自动识别面板
类型，余额/额度胶囊常驻输入框旁，仪表盘看全部站点，本地 Token 记账。

支持自动识别：New API、One API、Veloera、OneHub、DoneHub、Sub2API、
AnyRouter、VoAPI、Super-API，及自研面板兜底（家族兼容标注，不误报）。

## 特性

- **胶囊 + 状态弹层**：当前站点余额/最紧张额度窗口，剩余 >35% 绿、
  10–35% 黄、<10% 红；点开看各窗口进度条、重置时间、签到状态
- **仪表盘**：全部站点卡片（面板类型徽章、余额、剩余条、签到状态）、
  Token 用量（今日/近 7 天、输入/缓存/输出、按模型/会话）、诊断页
  （识别证据 + 逐能力矩阵）
- **零 token 消耗**：不发推理请求、不注入 prompt、不自动切换；
  识别与余额走面板公开/账户接口，记账读本地会话数据
- **Key 优先**：只用推理 sk- Key 查额度（New API 家族 / Sub2API）；
  Key 存 dsh 凭据库的 `credentialKey('dsh-relay-keeper', 站点id)`
  记录命名空间（$DSH_HOME 级共享，非 profile 隔离），插件自己的
  sites.json 只存站点元数据，密码不落盘
- **SSRF 安全探测**：默认拒绝私网/回环/metadata，凭据只发确认过的
  origin，日志脱敏

## 安装（内部开发版）

```sh
dsh plugin --profile web add ./dsh-relay-keeper-0.1.0.tgz
```

重启 dsh 后在设置里打开「中转站管家」，粘贴站点网址识别后保存；
推理 Key 可在添加时或站点卡上填入，直接进 dsh 凭据库，永不回显。
胶囊按当前会话模型所在的 provider 路由匹配站点（添加时填
「绑定 provider 路由」），也可在仪表盘关闭胶囊只用总览页。

![仪表盘](assets/dashboard.png)
![识别证据卡](assets/add-detect.png)
![胶囊与弹层](assets/popover.png)

截图为真实 dsh 0.3.0-rc.2 装机（隔离 profile，未存 Key，余额未知
不显示 0）。

## 状态

内部开发版。九家面板完整验证（识别/余额/模型/签到逐项真实验证）
完成前不对外发布。验证状态见 docs/verification.md。

MIT License.
