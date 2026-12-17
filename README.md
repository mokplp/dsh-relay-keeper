# 中转站管家 Relay Keeper (dsh-relay-keeper)

> **0.3.0**：UI 彻底重构（可爱风），胶囊可点开切换模型并看单价/本轮/今日花费，
> 计费页按模型排行今日花费。npm 发布与插件市场收录进行中。
> 九种面板尚未全部真实验证（New API、Sub2API 识别与余额经真实站点
> 验证，其余为夹具/文档级，能力矩阵逐项标注，不误报）。
> 验证状态见 [docs/verification.md](docs/verification.md)。

DeepSeek Harness 插件：多中转站统一管理。添加任意网址，自动识别面板
类型，余额/额度胶囊常驻输入框旁，仪表盘看全部站点，本地 Token 记账。

支持自动识别：New API、One API、Veloera、OneHub、DoneHub、Sub2API、
AnyRouter、VoAPI、Super-API，及自研面板兜底（家族兼容标注，不误报）。

## 特性

- **胶囊 + 状态弹层**：当前站点余额/最紧张额度窗口，剩余 >35% 绿、
  10–35% 黄、<10% 红；点开看各窗口进度条、重置时间、签到状态
- **仪表盘**：KPI 行（分币种总余额/今日/本月 Token/缓存命中）、
  站点卡片（面板徽章、余额走势、约可撑天数、公告、签到状态）、
  14 天用量趋势图、按模型/站点/会话用量表、本月 Token 预算条、
  诊断页（识别证据 + 逐能力矩阵）
- **导入 All API Hub 备份**：选择备份 JSON（支持加密备份密码解密），
  导入前预览去重，站点与令牌一次导入；备份里的登录密码不导入不保存
- **账号通道**：系统访问令牌优先（New API 家族 / Sub2API 读账户
  总余额、签到状态、公告）；也可账号密码登录，密码只在内存里换
  会话/刷新令牌，绝不落盘。验证码/Turnstile 站点会明确提示手动
- **零 token 消耗**：不发推理请求、不注入 prompt、不自动切换；
  识别与余额走面板公开/账户接口，记账读本地会话数据

## 安全设计（密钥隔离）

- 推理 Key 与账号令牌分开存 dsh 凭据库
  （`credentialKey('dsh-relay-keeper', 'site-<站点id>')` /
  `'acct-<站点id>'`，$DSH_HOME 级共享，非 profile 隔离）；
  插件自己的 sites.json 只存站点元数据，保存前扫描拒绝密钥形状内容
- 密钥只在宿主进程内存中使用：不进对话上下文、不注入 prompt、
  不提供任何给模型的读密钥工具、接口永不回传原文、UI 只显示
  「已保存」状态、日志/诊断/导出全部脱敏
- 插件 HTTP 路由：方法白名单 + 自定义头防 CSRF + 同源 Origin 校验，
  叠加 dsh 宿主登录态；密钥只发往你确认过的站点域名，跨域不带
- SSRF 安全探测：默认拒绝私网/回环/metadata，凭据只发确认过的
  origin，重定向逐跳复检
- **残余风险（实话）**：如果模型拿到电脑完全权限（任意读文件/跑命令），
  它能直接读 `$DSH_HOME/.credentials.yaml`，任何插件都挡不住。
  请在 dsh 沙箱/权限里把 `.credentials.yaml` 与插件数据目录设为
  禁止读取，日常不要给完全权限

## 安装

仓库地址：https://github.com/mokplp/dsh-relay-keeper
npm：https://www.npmjs.com/package/dsh-relay-keeper

从 npm 安装（把 `<profile>` 换成你实际在用的 profile 名，不要
默认假设是 `web`；dsh 版本需 ≥ 0.3.0-rc.2）：

```sh
dsh plugin --profile <profile> add dsh-relay-keeper
```

也可以从 GitHub 安装最新版：

```sh
dsh plugin --profile <profile> add https://github.com/mokplp/dsh-relay-keeper.git
```

不要用 `npm install` 直接装。出现 cordis/schemastery 的 peer 依赖
警告是已知的，不影响加载。更新时再跑一遍安装命令即可。

重启 dsh 后在设置里打开「中转站管家」，粘贴站点网址识别后保存，
或直接导入 All API Hub 备份。推理 Key / 系统访问令牌可在添加时或
站点卡上填入，直接进 dsh 凭据库，永不回显。胶囊按当前会话模型
所在的 provider 路由匹配站点（添加时填「绑定 provider 路由」），
也可在仪表盘关闭胶囊只用总览页。

![仪表盘](assets/dashboard.png)
![识别证据卡](assets/add-detect.png)
![胶囊与弹层](assets/popover.png)

截图为真实 dsh 0.3.0-rc.2 装机（隔离 profile，未存 Key，余额未知
不显示 0）。

## 状态

九家面板完整验证（识别/余额/模型/签到逐项真实验证）仍在进行，
未验证项在能力矩阵与 docs/verification.md 中如实标注。

MIT License.
