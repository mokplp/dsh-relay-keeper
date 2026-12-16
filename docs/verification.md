# 验证记录（P1 纵向切片，内部开发版）

日期：2026-12-16。发布门槛（用户定 B）：九家完整验证完才对外发布；
本文件区分「识别完成 / 接口验证 / 真实站点验证」，桩测试不包装成完整支持。

## dsh 运行时契约

| 契约 | 状态 | 证据 |
| --- | --- | --- |
| `conversation.input.right` 胶囊插槽 | ✅ 装机实证 | 真实 dsh 0.3.0-rc.2 隔离 profile：胶囊在模型选择器旁渲染，弹层 portal 到 body，窄屏 clamp 不溢出；关胶囊开关实测生效 |
| `conversation.composer.dock` 用量条 | 已接入，待有量验证 | 注册成功；本会话条读 `useProjection('tokenUsage')`，隔离环境无真实会话用量，未见条渲染 |
| `useProjection('modelSelection')` | 已接入 | 胶囊按 next/lastUsed.provider 匹配站点 providerRoute；隔离环境未配 provider，匹配逻辑未实测命中 |
| `settings.section` + `.icon` | ✅ 装机实证 | 设置导航出现「中转站管家」，仪表盘/证据卡/诊断/用量页均渲染 |
| `sidebar.footer.action` | ✅ 装机实证 | 侧栏底部渲染站点卡（余额/站名） |
| Host `webServer.register({kind:'exact'})` | ✅ 装机实证 | state/detect/sites/refresh/settings/credential 路由全通，POST 自定义头防 CSRF |
| `credentialKey('dsh-relay-keeper', id)` | ✅ 装机实证 | dummy Key 写入→hasCredential=true→清除→false；sites.json 无 Key；删站连带删记录。存储为 $DSH_HOME 级共享，非 profile 隔离 |
| `sessionPersistence.list/open(id,'read')/read()` | 形状已按类型修正 | list 返回 {header,revision}，read 返回 {events}，fork 继承前缀按 inheritedEventCount 跳过；隔离环境无历史会话，用量页为 0，未实测有量聚合 |
| `sessionProjections.register` | 未接入 | 自有增量投影后置；当前用量走 persistence 读取聚合 |

## 真实站点匿名只读识别回归（2026-12-16，本机探测）

只打公开接口（/api/status、/api/v1/settings/public、首页），无凭据、
无推理请求。7/7 与此前人工判定一致：

| 站点 | 判定 | 置信度 | 关键证据 |
| --- | --- | --- | --- |
| chongcheapi.com 崇澈 | New API | 高 | X-New-Api-Version 头，版本 v1.0.0-rc.47 定制分支 |
| vip.brioi.com | New API | 高 | HeaderNavModules/quota_display_type/checkin_enabled 等特征字段 |
| 91token.com | New API | 高 | 同上 + turnstile_check |
| zhenapi.ai 真API | Sub2API | 高 | /api/v1/settings/public code 0，版本 0.2.29-zhen.21 |
| jarvisai.to 贾维斯 | Sub2API | 高 | 同上，版本 0.2.29，api_base_url 含 /v1 |
| brioi.com | Sub2API | 高 | 同上，版本 0.2.25（与 VIP 两套系统，正确分开） |
| llmlux.com | 自研 | 低 | 两组公开接口均 404 |

发现：本机 DNS 经代理 fake-ip（198.18/15）应答，SSRF 层已对
「主机名解析到 fake-ip」放行（字面 IP 仍拒绝），否则代理用户全部站点
会被误杀。残余风险：DNS 检查与 fetch 二次解析的 TOCTOU 未做地址钉扎。

## 九家验证矩阵

图例：✅ 真实验证 / 🧪 假服务器或夹具 / 📄 文档与公开实现核实 /
❓ 未验证 / — 不适用。发布前每格须达 ✅ 或明确标注不支持。

| 面板 | 识别 | 余额/额度 | 模型/价格 | 签到状态 |
| --- | --- | --- | --- | --- |
| New API | ✅ 3 家真实站 | 🧪📄 /api/usage/token/ 假面板全链路；真实 Key 未测（不碰真实凭据） | 🧪 /api/pricing 解析；真实站匿名价未拉取验证 | 📄 checkin_enabled 可判开启；状态需账号鉴权，未测 |
| One API | 🧪 薄信封夹具（中置信） | 📄 billing 对有范围歧义；/api/usage/token/ 原版未证实 | ❓ /api/pricing 未证实 | — 原版无签到 |
| Veloera | 🧪 站名弱信号（中置信） | 📄 家族接口推定 | 📄 /api/user/models | 📄 存在，未测 |
| OneHub | 🧪 页面标识（中置信） | ❓ 能力矩阵标 unverified | 🧪 /api/available_model map 解析（需 Access Token，价格单位未证实） | ❓ 上游是否有未证实 |
| DoneHub | 🧪 页面标识（中置信） | ❓ 同 OneHub | 🧪 同上 | — 一般不暴露 |
| Sub2API | ✅ 3 家真实站 | 🧪📄 /v1/usage 多形状解析；真实 Key 未测 | 📄 /v1/models 无价格；model-plaza 未接 | — 标准版无（fork 有） |
| AnyRouter | 🧪 域名判定 | ❓ sk- 不查余额，需账号会话/PAT，未接 | ❓ | 📄 /api/user/checkin 需 cookie/PAT，可能有盾 |
| VoAPI | 🧪 页面标识（低置信） | 📄 旧版家族兼容推定，新版未验证 | ❓ | 📄 功能存在，路径未知 |
| Super-API | 🧪 页面标识（低置信） | ❓ 一切未知 | ❓ | ❓ |
| 自研兜底 | ✅ llmlux 真实站判自研 | — 自定义映射未做（P3） | — | — |

## 离线测试

`npm test`：19 项全过（SSRF 分类/归一化/私网拒绝/响应上限、
变色阈值边界、九家识别夹具、适配器解析、假 New API 面板
识别→刷新→状态全链路、用量聚合/会话上卷/缺失标注）。

## 未验证 / 遗留

- 真实 dsh 装机与截图：已完成（隔离 DSH_HOME，截图 assets/）。
  peer 依赖 cordis/schemastery 有 pnpm 警告但运行时正常加载。
  多插件共存（与 subusage 等同槽）未实测。
- 真实 Key 余额链路（New API / Sub2API）：需用户在自己 dsh 里
  配凭据引用后只读验证，本轮不碰真实凭据。
- 闭源三家（VoAPI/Super-API/AnyRouter）需样本站/账号逐项实测。
- sessionProjections 增量聚合、sidebar 插槽、credentials 写入口
  （P1 只引用已有凭据名，不提供 Key 输入框落盘）。
- 签到只显示状态（且多数面板状态需账号鉴权，P1 多为未知），
  执行签到后置。
