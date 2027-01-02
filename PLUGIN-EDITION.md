# 插件版维护与验证记录

`main` 只跟踪官方 `QuantumNous/new-api` 的 `main`，仅允许快进同步，不在此分支提交定制代码。所有定制和上游适配都在 `feat/plugin-edition` 上维护。插件版已合入官方 `ed47b314c`，定制功能参照 `be5049fa9`。推送此分支会触发 CI 与 GHCR 测试镜像工作流，部署前应核对工作流和镜像结果。生产标签与线上数据不由本分支更新，官方任务插件协议保持不变。

## 开关和导入

超级管理员进入「插件」。业务插件与官方任务插件的总开关相互独立。业务插件可直接安装，也可从 [示例目录](web/src/extensions/business/examples/) 选择单个 JSON 清单。安装默认关闭。关闭后可以卸载，重新安装并开启可恢复历史和仍有效的配置。管理后台每次保存整份业务插件列表，多位管理员同时修改时可能覆盖彼此的配置。

| 入口 | 开启后 | 关闭后 |
| --- | --- | --- |
| 钱包 → 钱包增强 | 三套主题，支持[布局导入](web/src/extensions/wallet/indigo.json)和导出 | 恢复官方布局。单独开启的营销入口仍显示 |
| 用户等级（钱包旁） | 实际到账充值与净消费分别按滚动天数统计，0 天取全部留存历史。消费依赖使用日志，请开启并保留。按列表顺序取达标的最高等级，在有效分组倍率上再打折。标准钱包和增强钱包在余额下方显示等级及升级进度，统计缓存 30 秒 | 新请求取消等级优惠，保留原分组和活动价 |
| 业务插件 → 随机抽奖 | 钱包 → 奖励中心，管理员可管理活动 | 禁止新抽奖和活动修改。已成功请求按原请求 ID 重试只返回原结果 |
| 业务插件 → 定向赠礼 | 指定用户领取 | 停止新领取，保留发放记录 |
| 业务插件 → 消费返还 | 钱包显示进度，活动到期后结算 | 隐藏进度，禁止新增和修改。已经启用的活动继续按规则累计和结算，避免损害已承诺权益 |
| 业务插件 → 易支付订阅价格显示人民币 | 适用于易支付以人民币收款的站点。钱包套餐、购买弹窗及后台按易支付下单金额显示，不换汇，不改变余额扣款 | 恢复原版价格显示 |
| 业务插件 → 概览 · 今日书卷 | 按北京时间零点以来的个人 Token 用量估算英文书籍篇幅，可切换莎士比亚作品。保留最近 24 小时统计 | 恢复原概览，年度回顾按独立开关展示 |
| 业务插件 → 年度回顾 | 概览及个人资料可查看本人 2026 年留存用量统计（北京时间），按调用次数选出最常用的模型。打开回顾后播放可暂停的配乐《Where the Year Meets Dawn》。默认于北京时间 2027-02-01 零点隐藏，可修改或清空停止展示日期 | 隐藏入口并停用回顾接口 |
| 业务插件 → 订阅限时特价 | 按套餐设置起止时间和特价，套餐卡片与购买弹窗共享同一截止倒计时。余额、易支付和 Waffo Pancake 在建单时取价，Stripe 和 Creem 沿用外部商品价 | 新订单恢复原价，已创建的订单金额不变 |
| 业务插件 → 分组限时特价 | 按分组设置起止时间和优惠倍率，保留更低的专属倍率。模型广场和密钥选组显示优惠 | 新请求恢复常规倍率 |
| 业务插件 → API 对话记录 | 超级管理员可在「系统设置 → 安全与限制」查看及逐条删除。启用前告知用户。主库长期保留每次支持的 HTTP 请求中最后一条可识别的用户文本及可见回复，遮盖识别出的凭据。工具回传可能没有用户文本。旧记录的缺失内容无法补回 | 停止采集并隐藏入口，保留历史 |
| 业务插件 → 二次分发排查 | 在「系统设置 → 安全与限制」按密钥查看近 10 分钟的网段切换，结果仅供复核 | 停止统计并清空本机临时数据 |
| 业务插件 → 使用日志工作台 | 使用日志使用半透明面板，底层筛选、分页、导出和权限逻辑沿用官方实现 | 恢复官方使用日志页面 |
| 业务插件 → API 密钥工作台 | 操作列紧邻密钥，表格独立滚动，底层创建、编辑、撤销、记录查看和分组特价沿用官方实现 | 恢复官方 API 密钥页面 |
| 业务插件 → 等级活动 | 按等级设置活动起止日期、等级门槛、CDK 库存和赠送钱包额度。用户只看到自己当前可参加的活动 | 停止新活动发放，已有钱包额度和已领取 CDK 不回收 |
| 业务插件 → 首次充值奖励 | 配置首次成功充值的门槛、CDK、赠送额度和活动日期。支付回调具备幂等保护，每个用户只发放一次 | 停止新用户奖励，历史发放记录保留 |
| 业务插件 → 订阅分组限制 | 套餐编辑器可配置购买和使用分组 | 隐藏编辑项。禁止通过接口新增或清空限制，原套餐和订阅快照继续执行 |
| 用户管理 → 充值记录 | 查看用户充值订单、金额、到账额度与时间 | 隐藏充值记录入口，不改变原有订单 |
| 业务插件 → 充值额度有效期 | 设置默认及指定用户的有效期，并为已有充值补设过期时间 | 停止插件管理过期规则，不删除既有的有效期记录 |
| 业务插件 → 充值/订阅赠码 | 配置充值或订阅触发活动，导入运营方提供的通用礼品或软件激活码 | 停止新的赠码发放，保留已发放记录 |
| 业务插件 → 个人资料界面 | 启用定制账户概览、通知和偏好页 | 恢复官方个人资料界面 |

希望完全回到官方钱包外观时，关闭钱包增强和三个奖励插件。返现结算需要主节点运行、支付合规确认及消费日志正常。停用前核对进行中的活动，不能把隐藏入口当作停止支出。原有个人概率调整逻辑未修改。付费参与者可能在相同价格下获得不同中奖机会，用户侧看不到完整赔率和调整依据。独立合规审查及授权尚未完成，未上线。

## 更新边界

官方任务插件没有 React 页面替换、订阅预扣资格和与钱包原子记账的接口。清单只选择已随应用编译的实现。当前支持 v1，未知版本会被拒绝。切换开关、导入主题无需重新构建。新增业务代码、独立升级实现或采用新的界面组件，需要更新此分支并重新构建。原版 Docker 镜像无法直接加载这些扩展。已有的支付、确认、表单、开关和对话框继续使用项目组件。新增钱包布局负责原有组件不具备的主题、统计区和页面组织。

业务实现集中在 `extensions/{business,rewards,subscriptions}`、`web/src/extensions/{wallet,business}` 和 `web/src/features/rewards`。宿主适配包括 `model/extension_host.go`、`model/task_settlement.go`、`model/subscription_groups.go`、`controller/{rewards,wallet_layout}.go`、`router/business_extensions.go` 和 `service/reward_task.go`。抽奖、赠礼和返现共用活动与账本实现，开关独立。

### 跟进官方更新时需要复查的原有文件

| 原有文件 | 接入原因与升级风险 |
| --- | --- |
| `controller/misc.go`、`model/option.go` | 公开已启用 ID 与钱包布局，验证注册表，保存出错时阻止发布错误状态。检查状态缓存和选项同步 |
| `main.go`、`router/api-router.go` | 挂载后台结算任务和业务路由。检查主节点职责、路由分组 |
| `middleware/access_token_routes.go`、`middleware/rate-limit.go` | 限制为交互会话，限制抽奖请求频率。检查权限和限流 |
| `model/main.go` | 注册扩展表及 SQLite 旧表新增列。检查迁移顺序 |
| `model/subscription.go`、`controller/subscription.go` | 套餐、快照、购买资格、余额支付与可用订阅筛选。检查旧套餐和缓存 |
| `controller/subscription_payment_{creem,epay,stripe,waffo_pancake}.go` | 在每个建单入口验证购买权限。新增支付通道也要复查 |
| `service/{billing,billing_session,funding_source,tiered_settle}.go` | 在预扣和自动换组时选取合格资金来源，退款失败停止再次扣款。合并风险高 |
| `controller/relay.go`、`model/task.go`、`service/{task_billing,task_polling}.go` | 任务提交和轮询可能乱序，仅以最终金额统计消费。检查失败、退款和并发路径 |
| `model/midjourney.go`、`service/midjourney.go` | 保存并沿用原计费分组，退款冲减正确的分组 |
| `web/src/features/task-plugins/index.tsx` | 增加管理入口，复查页面权限与选项卡 |
| `web/src/features/wallet/{index.tsx,components/subscription-plans-card.tsx}` | 接入布局、独立活动入口和耗尽显示。若官方合入 #8874，复核并移除重复实现 |
| `web/src/features/subscriptions/{types.ts,lib/plan-form.ts,components/subscriptions-columns.tsx,components/subscriptions-mutate-drawer.tsx,components/dialogs/subscription-purchase-dialog.tsx}` | 套餐分组的配置、展示与提交。复查省略字段和显式空列表的区别 |
| `common/log_text.zh-CN.json`、`web/src/i18n/locales/{en,fr,ja,ru,vi,zh,zh-TW}.json` | 日志和界面文案，合并时保留新旧键 |
| `controller/relay_task_plugin_test.go`、`model/task_cas_test.go`、`service/task_polling_test.go` | 保留异步结算竞态回归测试 |

以上共 42 个已有文件。官方升级时以核验过的上游提交为基准，在独立工作区集成。优先复查支付、计费、异步任务及数据库，再验证所有插件关闭和逐个开启。新增文件也要一并审查，不能只查看 tracked 文件的 git diff。

## 本地验证

- `GOPROXY=off go test ./controller ./router ./service ./relay ./model ./extensions/... -count=1` 通过。覆盖配置错误、独立停用、重复请求、并发、历史记录、返现结算、套餐限制和换组等。
- 在 web 下运行 `node_modules/.bin/vitest run src/extensions src/features/rewards src/features/wallet src/features/subscriptions src/features/task-plugins --maxWorkers=4`，43 个文件、689 项通过。涉及文件的 oxlint、`bun check -b`、`bun run build` 通过。随后 `GOPROXY=off go build -o /dev/null .` 通过。
- Chromium 离线预览使用模拟接口，验证钱包切换、抽奖入口消失、同时显示抽奖和赠礼、返现进度及手机宽度。没有发起真实付款。
- 后续插件管理扩展涉及的后端测试和前端测试均在相应提交中运行。本轮个人资料更新另跑 13 项相关前端测试、类型检查、lint 和生产构建；Chromium 预览检查桌面、手机与插件关闭状态，控制台无页面错误。

### 数据库演练

SQLite 3.50.4。用 git archive 分别导出官方 v1.0.0-rc.53 的 014325359 和原定制版 be5049fa9，用各自的 migrateDB 建立临时库并填入测试数据。插件版对空库、官方库和定制库副本各迁移两次，验证余额、套餐、历史任务、分组快照、奖励记录和唯一约束，结果通过。再用旧定制版读取升级后的定制库副本并校验余额、奖励和分组，结果通过。未在生产数据库上执行操作。

本次命令如下，测试夹具位于本次会话的临时目录，非仓库常驻命令。

```sh
d=/tmp/new-api-upgrade.cGsv5D
(cd "$d/old" && REHEARSAL_DB="$d/release.db" GOPROXY=off go test ./model -run '^TestPluginRehearsal$' -count=1)
(cd "$d/custom" && REHEARSAL_DB="$d/custom2.db" GOPROXY=off go test ./model -run '^TestPluginRehearsal$' -count=1)
cp "$d/custom2.db" "$d/custom.db"
REHEARSAL_DIR="$d" GOPROXY=off go test -overlay="$d/overlay.json" ./model -run '^TestPluginRehearsal$' -count=1 -v
(cd "$d/custom" && REHEARSAL_DB="$d/rollback.db" GOPROXY=off go test ./model -run '^TestPluginRollback$' -count=1)
```

MySQL、PostgreSQL 真实隔离实例及独立日志库尚未验证。没有启动数据库服务、安装依赖或连接现有数据库。不能据此认定跨库兼容或可上线。回滚首选关闭界面或独立功能。回退旧定制程序前应停止新交易，核对在途付款、已发奖励和未结算任务，备份主库与日志库，并确认旧程序不会重新开放已停用的活动。旧版不识别新开关，直接恢复旧备份也会丢失备份后的交易。
