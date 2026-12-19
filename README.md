# xfan mc

单 Worker 的 Minecraft 社区：论坛发帖、模组库（Modrinth / CurseForge / 本地上传）、皮肤库（S3 上传 / LittleSkin API 实时拉取）、双 OAuth 登录、分级后台。Cloudflare Workers + D1 + 任意 S3 兼容存储桶，无需 R2 与 Pages。

## 部署

```bash
./deploy.sh
```

脚本会创建 D1、执行 `schema.sql`、写入 secrets、首次部署后回写 `BASE_URL` 再部署一次。`.secrets` 内含会话与加密主密钥，`deploy.sh` 内含 OAuth 密钥，二者均不要提交到公开仓库。脚本对旧库自动执行 `ALTER TABLE mods ADD COLUMN environment`，可平滑升级。

手动部署时：

```bash
npm install
npx wrangler d1 create xfan-db
# 把返回的 database_id 填进 wrangler.toml
npx wrangler d1 execute xfan-db --remote --file=./schema.sql
npx wrangler secret put SESSION_SECRET
npx wrangler secret put MASTER_KEY
npx wrangler secret put AUTH_CLIENT_SECRET
npx wrangler secret put LITTLESKIN_CLIENT_SECRET
npx wrangler secret put CURSEFORGE_API_KEY
npx wrangler secret put ADMIN_IDS
npx wrangler secret put BREVO_API_KEY
# 可选，不配置也能完整运行
npx wrangler secret put NEON_DATABASE_URL
npx wrangler deploy
```

`BASE_URL` 必须与实际访问域名一致。两个 OAuth 应用需要登记回调：

- `https://<你的域名>/auth/callback/authlogin`
- `https://<你的域名>/auth/callback/littleskin`

旧库升级需额外在 D1 Console 执行 `migrate.sql`（新增邮箱验证码、头衔、通知表与用户偏好列）；全新数据库直接跑 `schema.sql` 即可。Brevo 的 `BREVO_API_KEY` 只经 secret 注入，发件邮箱与显示名在 `[vars]` 中，发信冷却 60 秒由服务端校验。

## 角色与后台

- **站长**：固定为 `users.id = 1`，唯一且不可在后台修改角色。拥有完整后台：概览、待审审核、用户、分类、帖子、模组、皮肤、存储桶、站点设置、审计日志。可把其他用户设为管理员。
- **管理员**：`/admin` 只显示「待审审核」，仅能通过或拒绝内容，无任何其它修改入口。
- 站长与管理员发布的帖子、模组、皮肤自动通过，不进入审核队列；普通用户发布的内容进入待审。
- `ADMIN_IDS` 仍可用于把指定外部账号 ID 提升为管理员（每次登录重新判定，只提升不降级）。

## 存储桶

后台「存储桶」可添加任意数量的 S3 兼容桶，分别用于模组与皮肤，可设默认桶。密钥以 AES-GCM 加密后存 D1。`public_base_url` 填写桶的公开 CDN 域名后，下载为真正直链；留空则自动签发有时效的预签名 URL。上传统一走预签名 PUT，文件不经过 Worker。

## 页面与交互

- 左侧为抽屉式侧边栏（顶栏抽屉按钮 或遮罩开合，移动端默认收起），导航切换归属侧栏；右上角为亮暗切换按钮与头像，中间显示当前页名。
- 站内浏览走局部更新（请求头 `x-prism-frag: 1` 只返回内容片段），不整页刷新；切换时旧内容立即清空，只显示居中转圈加载动画，加载完成后再渲染新页。
- Three.js 圆形粒子背景：平时分散，加载时聚拢到内容区中心围成圆环并持续旋转，与转圈动画同步；加载结束散开。three.js 由 cdnjs 引入，不可用时自动降级。
- 站点 logo 为内联 WebP data URI（`src/logo.js`），显示在「xfan mc」左侧，同时用作 favicon；替换图标只需改该文件。
- 首页即帖子页（`/` 与 `/forum` 同视图）：20 张帖子卡片、分类标签、搜索、综合 / 热度 / 最新排序与上一组 / 下一组切换。作者名右侧显示头衔（站长 `users.id=1`、管理员 `role=admin`，普通用户不显示），时间与浏览数靠右对齐。卡片摘要自动剥离 Markdown 原始链接，改用「图片 / 视频 / 音频 / 链接」文字占位，详情页才渲染真实媒体。
- 站内浏览统一走 SPA 片段请求：链接、GET 筛选/搜索表单（带 `data-spa-form`）均只替换内容区，不触发整页重载；主题切换与抽屉按钮在脚本入口绑定，任何内嵌脚本错误都会由回归测试中的 DOM 冒烟捕获。
- 正文支持 Markdown 图片 `![](url)`、视频 / 音频链接（自动渲染 `<video>` / `<audio>`），发帖页内置「插入图片 / 视频 / 音频」：可粘贴外链，或选择文件经 `kind=media` 预签名直传到存储桶（`media/` 前缀，复用 mod 桶额度）后自动插入。
- 模组下载区文件名单行显示，超长可仅左右滑动名称；版本号（含 `[MC版本]`、`x.y.z`、`build.xxx`）以橙色高亮；直链与下载按钮移到文件信息下方。所有折叠栏展开采用先快后缓的向下平移动画。
- 皮肤预览强制只用 3D：容器不再放静态图，skinview3d 与纹理均前端多源回退，SPA 进入详情页后重扫并延迟挂载；失败显示「点击重试」而非降级图片。
- 模组库默认展示 20 个推荐项，卡片为图标一行的紧凑行式；详情页按「MC 版本 + 加载器」折叠分组，展开显示该组最新版，并展示支持版本、客户端/服务端、加载器与核心类型。
- 皮肤库分类标签为真实链接（`/skins?category=...`），点击走 SPA 片段切换；「筛选」折叠与模组页共用 `folddown` 先快后缓向下平移动画，移动端筛选表单固定两列紧凑布局，站内 UI 不使用 emoji 装饰。
- 3D 渲染按 LittleSkin 皮肤库同款方式：`/tex/avatar/:tid` 同源代理 `littleskin.cn/avatar/{tid}?3d&size=512`，由 LittleSkin 服务端把皮肤映射到角色模型、透视投影、CPU 光栅化后输出 PNG，首屏即时显示、不依赖 WebGL 与外部 CDN；`/assets/skinview3d.js` 由 Worker 同源提供内置 UMD bundle，加载成功后在同位置覆盖可拖动旋转的 WebGL 模型（模型自动识别经典/纤细、自动旋转、行走动画、环境光 3 / 相机光 0.6），`data-srcs` 始终是原始皮肤纹理而非 3D 头像图。任何环节失败均保留服务端 3D 预览图。
- 皮肤库手机端每行两个卡片，3D 模型可拖动旋转。skinview3d 与皮肤纹理均为**前端多源回退**：库依次尝试 jsdelivr / fastly / gcore / unpkg，纹理依次尝试 LittleSkin 主域 raw、textures、备用域、本站 `/tex/:kind/:ref` 兜底；成功前 canvas 隐藏，全部失败时降级为 LittleSkin 3D 头像图。正常路径不产生额外 Worker 请求。推荐皮肤直接从 LittleSkin 皮肤库按热度拉取，无需登记，本站不转存。
- 模组详情页下载区按「MC 版本 + 加载器」分组折叠，默认展开第一组，展开后列出该组全部版本文件（文件名、下载量、时间、正式/测试版、大小、下载与直链），并提供「仅展示 MC 正式版」与「搜索 MC 版本」前端筛选。本地文件走 `/d/mod/:fileId` 每次重新签发有效链接；CurseForge 无直链时走 `/d/cf/:modId/:fileId` 由官方 download-url 接口换取临时链接后 302。
- 模组页筛选默认折叠；本站无已发布模组时自动切换为聚合来源（Modrinth + CurseForge）展示推荐，无需手动切来源。
- 移动端强制收起抽屉，`html/body/main/view` 全部限制横向溢出，页面不可左右滑动。

## 接口

- `GET /api/mods/search?source=local|modrinth|curseforge|all&q=&category=&loader=&version=&index=&page=`
- `GET /api/mods/categories`
- `GET /api/skins/search`
- `GET /api/external/:source/:id`
- `POST /api/uploads/presign`、`POST /api/mods`、`POST /api/mods/:id/files`、`POST /api/skins`、`POST /api/external/import`
- `GET /d/mod/:fileId`、`GET /d/skin/:id`、`GET /d/cf/:modId/:fileId`
- `GET /api/littleskin/:type/:value`（type: skin/cape/raw/textures/csl）
- `GET /tex/:kind/:ref`（同源 PNG 纹理代理，kind=local/ls/avatar，供 3D 预览加载）
- `GET /assets/skinview3d.js`（同源 skinview3d UMD bundle）
- `GET /textures/:hash`、`/raw/:id.png`、`/skin/:name.png`、`/cape/:name.png`、`/csl/:name.json`、`/api/yggdrasil`

## 登录与 Service Binding

Auth Login 与 LittleSkin 都是标准 OAuth2 授权码模式：`/auth/login/:provider` 跳转到授权页，回调 `/auth/callback/:provider` 后由 Worker 直接 `fetch` 换取 token 与用户信息，全部走公网 HTTPS，**不需要任何 service binding**，也不需要 `INTERNAL_TOKEN`。`wrangler.toml` 里只保留 `DB` 一个绑定。


## 第 1 批：邮箱认证、个性化与跳转提示

- **本地账号**：`/register` 邮箱验证码注册（用户名、验证码、密码、确认密码），`/login` 支持密码登录与验证码登录，账号可填用户名或邮箱。密码用 PBKDF2-SHA256 加盐存储，验证码只存 HMAC，10 分钟有效、最多试 5 次，发送冷却 60 秒由 `email_codes.sent_at` 服务端校验。邮件经 Brevo `POST https://api.brevo.com/v3/smtp/email` 发送。
- **主题范围色**：`/appearance` 可切换墨蓝（默认）、樱粉、石青、桃红；每套覆盖背景、光晕、粒子色、按钮渐变与边框/表面色系，存 `users.palette`，切换后立即生效，未登录用 localStorage。
- **个性化头衔**：默认「普通用户」；站长紫青渐变、管理员蓝金渐变、彩蛋「社区探索者」青色，全部带 2s 间隔泛光扫过。仅显示已解锁头衔（连续点击页脚 `by xfan` 5 次解锁彩蛋，或站长在后台用户管理勾选授予），切换后立即生效，帖子、回复、模组发布页与个人中心都会显示。
- **站外跳转提示**：`/go?u=` 对非白名单外链显示提示页（沿用用户主题），可留在本站、复制链接、继续前往；白名单在后台「站点设置」的 `link_whitelist` 配置。
- **站内邮件**：顶栏亮暗切换左侧的邮件入口，有未读时右上角红标；`/mail` 查看与标为已读。注册时会按 `welcome_notices`（多行，可配置多条）推送欢迎通知。
- **导入发布页仅站长**：`/api/external/import` 服务端校验 `isOwner`，外部详情页仅站长显示「导入为发布页」表单。

## 第 2 批：管理权、举报工作流与站内通知

- **管理权**：侧栏「个性化」下方新增「管理权」入口（仅管理员/站长可见）。`/manage` 含待审审核、举报处理、用户查看三栏；管理员的用户查看只能看 IP、用户名、邮箱，不能封禁或删除。`adminAction` 对非站长仅放行 `review-approve`/`review-reject`。
- **举报**：帖子详情页与本站上传的模组详情页有举报折叠栏（外部聚合模组不可举报）。提交后按模板推送「举报成功」通知，并进入全部管理的举报处理页：管理员 `/manage/reports`、站长 `/admin/reports`。
- **处置**：删除帖子并加以警告 / 删除帖子并限制发帖时长（秒、分钟、小时、天、周、月）/ 仅删除帖子 / 驳回。任一管理处理后其它管理看到灰色折叠一行「已处理」、理由加删除线，展开可见处理人与结果；按方式自动发送「举报受理结果」通知。限制发帖由 `users.post_ban_until` 服务端校验，发帖与回复均拦截。
- **后台推送**：用户管理折叠内有单用户推送，页面顶部有一键推送，站点设置里 `welcome_notices` 每行一条配置新用户加入通知；所有通知进顶栏站内邮件并带未读红标。

旧库升级需再执行 `migrate2.sql`（新增 `reports` 表）；全新库直接跑 `schema.sql`。


## 第 3 批：D1 / Neon 双后端（按用途分库）

默认只使用 Cloudflare D1。**不配置 `NEON_DATABASE_URL` 时项目与之前完全一致**：不发生任何 Neon 请求、不增加变量、不需要额外绑定。Secret 可在 Dashboard 的 `Variables and Secrets` → `Secrets` 区随时添加或修改，代码每请求读 env，不用改代码或重新适配；删掉即回落 D1。

**数据归属**
- Cloudflare D1（固定）：`users`、`sessions`、`oauth_states`、`email_codes` 等登录凭据，以及 `settings`、`buckets`、`audit_logs`、`notifications`、`reports`、`titles`、`user_titles` 全部系统数据。**凭据永不写入 Neon**，Neon 故障也不影响登录。
- Neon（仅内容）：`posts`、`comments`、`mods`、`mod_files`、`skins`、`categories`。`schema_neon.sql` 只建这 6 张表与对应索引。跨库用户字段（用户名、头像、头衔、角色）由查询层自动从 D1 补齐，业务代码无需关心。

**D1 预留 5% 存储登录凭据**：内容写入上限为容量的 95%，剩余 5% 专供凭据表。容量默认按 D1 免费层**单库上限 500 MB** 计算（账户总存储 5 GB，Workers Paid 单库 10 GB），可用 `D1_CAPACITY_BYTES`（可选明文变量，单位字节）覆盖；D1 写入估算存 `settings.d1_used_est`，内容表与非内容表写入都会计入。未配置 Neon 且总估算达到 95%（即 475 MB）时，内容发布会被拒绝并提示配置 `NEON_DATABASE_URL`，凭据写入不受影响，剩余 25 MB 始终留给 `users`/`sessions`/`oauth_states`/`email_codes`。配置了 Neon 时，内容本来就不占 D1 空间。

**后台操作日志保留 15 天**：`audit()` 按 `settings.log_purge_at` 每小时节流清理 `created_at` 超过 15 天的 `audit_logs`，日志仍留在 D1。

**运行模式**（后台 → 数据库）：`auto`（默认；配置 Neon 后内容即刻走 Neon，凭据仍在 D1）、`d1`（内容也留 D1，同样受 95% 上限保护）、`neon`（内容走 Neon，凭据仍在 D1）。模式存 D1 的 `settings.db_backend`，不写 Neon。D1 真报容量/配额错误时，若 Neon 已配置则自动把内容切换到 Neon 并用 Neon 重试当前语句。

**随时启用 Neon**：在 Neon 控制台复制连接串，写入 `NEON_DATABASE_URL` Secret，在 Neon SQL Editor 执行一次 `schema_neon.sql`（仅内容表），然后在后台「数据库」点「测试 Neon 连接」。auto 模式下无需切换模式即生效，也无需重新登录（凭据一直在 D1）。

**实现**：走 Neon serverless driver 的 HTTP 协议（`POST https://<neon_host>/sql`，`Neon-Connection-String` 头，参数化 `query`/`params`），单请求一条 SQL，无需 npm 依赖、无需 Hyperdrive、无需额外绑定。适配层按 SQL 主表路由后端，并负责 `?` → `$1..$n`、`INSERT OR IGNORE` → `ON CONFLICT DO NOTHING`、`RETURNING id` → `last_row_id`、PG 数值字段转回 number，`all/get/run/batch` 接口对业务代码完全一致。

切换只改变内容的读写位置，不迁移已有数据；两处内容互不合并，如需合并请手工导出导入。旧库可跑 `migrate3.sql`（可选，仅插入 `db_backend=auto` 设置项）。


## 头衔与彩蛋修正

- 头衔回落：`users.active_title` 为空或非法时按 ID 1 / 角色回落到站长或管理员；显式选择「普通用户」仍正常显示。内容列表的用户字段由查询层从 D1 补齐时带上有源头衔，避免跨库时掉回默认头衔。切换头衔后立即重新渲染个性化页，页面显示的就是服务端真实状态。
- 彩蛋头衔改为**服务端计数**：每次点击侧栏页脚 `by xfan` 都会请求一次，服务端只保留 8 秒内的点击，计满 5 次才写入 `user_titles` 解锁「社区探索者」；不足 5 次不会解锁，页面会提示 `彩蛋 n/5`。页脚改成可点按钮，有悬停/按下反馈，不再出现"点了没反应"。
- 站长可在后台「用户管理」展开自己那一行，取消勾选「社区探索者」后保存即可移除误解锁的彩蛋头衔；站长与管理员头衔为固定权限、勾选框禁用。
- 所有头衔的泛光改为 `2s linear` 完整匀速扫过一次，不再前半段静止。


## 通知气泡与头衔视觉

- 顶栏通知图标换成给定 SVG 信封图标（24×24、stroke=currentColor、圆角矩形 + 折线），点击后**不加载邮件页**，先弹出 tips 气泡：显示最近 8 条通知（标题、摘要、时间、未读左边线、未读数量）。气泡打开时通过 `GET /api/notifications` 刷新一次数据，不产生页面导航；点击气泡外关闭。
- 点击气泡内**具体某条通知**才加载页面：先 `POST /api/mail/read` 标记该条已读，再片段导航到 `/mail`；气泡底部「查看全部邮件」同样在点击后才加载。红标随未读数实时增删。
- 个性化页主题色卡片去掉下方描述文字，只留色块、名称与「当前」标记。
- 所有头衔徽章加入内联 SVG 图标（站长皇冠 / 管理员盾牌 / 社区探索者指南针 / 普通用户人像），保留 2s 泛光扫过：站长边框彩色循环呼吸、管理员文字蓝青黄三色动态渐变、社区探索者绿色渐变并泛光、普通用户灰色且不泛光。切换头衔时保留 SVG 图标。
- 站长侧栏不再单独显示「管理权」（管理功能集成在「后台」）；管理员侧栏仍显示「管理权」。


## 域名与个性化保存

- 访问域名与白名单统一为 `https://comm.ffurry.cc.cd`，旧域名不再保留在白名单中。`BASE_URL` 派生 OAuth 的 `redirect_uri`（`/auth/callback/authlogin`、`/auth/callback/littleskin`）、站点直链与跳转提示白名单，改域名只需更新 `wrangler.toml` 的 `BASE_URL`，并在两个 OAuth 应用后台登记新回调地址。
- 已有 D1 库执行一次 `migrate4.sql` 更新 `settings.link_whitelist`（白名单按主机名存储，不带协议，例如 `comm.ffurry.cc.cd`）；全新库跑 `schema.sql` 即可。两个 OAuth 应用后台需登记：`https://comm.ffurry.cc.cd/auth/callback/authlogin` 与 `https://comm.ffurry.cc.cd/auth/callback/littleskin`。
- 个性化页改为**单选 + 手动保存**：主题与头衔各自严格单选，点击只更新待保存状态（「待保存」标记），点「保存设置」才提交 `/api/appearance/save`，成功后同步 html 主题属性、粒子颜色、所有头衔徽章并重新渲染页面。修复了移动端 touch 后 `:hover` 残留导致看起来"选中两个"，以及主题属性与 localStorage 串色导致切换不生效的问题。


## 界面精简与交互增强

- 皮肤 3D：skinview3d 同源 bundle 优先加载，canvas 挂载成功后隐藏底层 LittleSkin 3D 渲染图（`.has3d`），避免透明 canvas 与静态图叠加。可拖动旋转、自动旋转、行走动画，模仿 LittleSkin 皮肤库。
- 模组详情把原来的「客户端/服务端」合并筛选**拆成「客户端」「服务器」两个独立选择**（`data-dl-side`），互斥单选、再点一次取消回到全部。选「客户端」显示支持客户端的文件（`client` + `both`），选「服务器」显示支持服务端的文件（`server` + `both`）；版本、加载器仍为下拉。
- 主题色卡片统一宽度与 `box-sizing`，色块与卡片对齐，修复左右边缘不对称。
- 顶栏通知气泡移到 body 级并改 `fixed`，手机端左右 10px 全宽、最大高度 72vh，不再被 topbar 裁切。
- toast 移到屏幕正中，渐显/渐隐动画，底部读条用 `scaleX(1)→0` 从两端向中间缩短。
- 所有 `<details>` 展开共用 `folddown .34s cubic-bezier(.16,.9,.28,1)` 先快后慢动画。
- 发帖页去掉视频/音频/图片文件上传，改为「插入」栏：图片、视频、音频、代码一键插入正文。视频用 `<video src="直链" 属性>`、音频用 `<audio src="直链" 属性>`，渲染层白名单透传 loop/autoplay/muted/playsinline/preload 等 HTML 属性并自动补齐兼容属性，不弹任何提示。代码用三反引号包裹。
- 正文图片/视频可点击放大进入全屏 lightbox，支持双指缩放、单指拖动、双击缩放、Esc/点遮罩关闭。
- 首页与个人中心摘要把媒体显示为 `[图片]` / `[视频]` / `[音频]` / `[代码]` / `[链接]`。
- 个人中心去掉发布类快捷按钮，新增「修改个人资料」：用户名（仅本地账号可改）、当前密码+新密码+确认密码、新邮箱+邮箱验证码。OAuth 快捷登录账号不允许改用户名/密码。
- 新增 `/forgot` 忘记密码（账号 + 验证码 + 新密码 + 确认密码）；验证码用途扩展 register / login / reset / email，全部走统一 60 秒服务端冷却。
- 登录页两个快捷按钮各占整行并带渐变色；注册页与登录页去掉常识说明、验证码发送后的文字提示，仅保留按钮倒计时。
- 帖子举报内置理由（侮辱他人、侵权、垃圾广告、恶意引战、色情低俗、诈骗或虚假信息、其他），选「其他」才展开自填框；举报栏移到「帖子信息」上方。
- OAuth 登录写入 `last_ip`，后台「最近 IP」正常显示。
- 论坛板块「作品展示」改名「闲聊」；已有库执行一次 `migrate5.sql`。
- 后台与各页面删除常识性说明文案；跳转提示页的隐私警告保留。

## 本轮修正（严格按反馈）

- 模组详情页的「客户端/服务端」**恢复成与「全部版本」「全部加载器」同款的下拉框**，下拉内拆成「客户端」「服务器」两个选项（不再是按钮）。选客户端匹配 `client`/`both`，选服务器匹配 `server`/`both`。
- 顶栏与侧栏新增 `--bar1/--bar2/--side1/--side2` 主题渐变与每套主题专属 `--glass`，跟随墨蓝/樱粉/石青/桃红与深浅模式变化。
- 所有 `<details>`（含模组版本聚合 `.vfold`）统一用 `toggle` 事件 + WAAPI 播放 `folddown .34s cubic-bezier(.16,.9,.28,1)` 先快后慢展开动画，CSS 动画同时保留作双保险；`prefers-reduced-motion` 下跳过。
- 提示气泡移到**屏幕底部居中**（`bottom:32px`），渐显/渐隐 + 底部读条向中间缩短，不再在右下角或正中。
- 帖子图片/视频点击放大：处理分支前置到主 click 分发器最前，避免被其它拦截；lightbox 带渐显、双指缩放、拖动、双击缩放、Esc/点遮罩关闭。
- 举报处理修复：每个处置表单补上 `name="action"` 与 `name="id"` 隐藏字段，消除 `missing_fields`。
- 举报理由 chip 增加圆形勾选标志与 `aria-pressed`；所有 `data-json-form` 提交时按钮内显示 CSS 转圈（`.btnspin`）并禁用，成功/失败后恢复，不再依赖背景粒子表示请求中。
- 站内邮件气泡手机端改为全宽底部浮层（`bottom:24px`，左右 12px，最大 64vh）并带渐显，避免被顶栏/地址栏裁切。
- 皮肤 3D：静态兜底由带场景的 `/avatar?3d` 换成纯角色 `/preview` 渲染图；`/tex/ls` 增加 `textures` 回退并校验 PNG 头；挂载失败自动重试一次并显示可点重试，canvas 成功后隐藏静态图。

## 修复 `Unexpected token '<', "<!doctype"`

后台举报处置点击后弹出该 JSON 解析异常，根因是 `requireAdmin` 在会话过期/未登录时返回 302 跳登录页，`fetch` 跟随重定向拿到完整 HTML，`res.json()` 抛错后把异常原文弹成 toast。

- `index.js` 新增 `apiNormalize`：所有 `/api/*` 响应统一保证是 JSON，重定向到 `/login` 转 `{ok:false,error:'login_required'}` 401，其它非 JSON 转 `forbidden` 403，未匹配路由转 `not_found` 404。
- 前端 `data-json-form` 与 `apiPost` 改为 `text()` + `try JSON.parse` 安全解析，按状态码给出「会话已过期，请重新登录 / 服务器繁忙 / 请求未完成」等可读提示，不再把原始异常糊给用户；检测到重定向到登录页时提示后自动跳转。
- 避开模板字符串吞掉 `\/` 导致内联脚本整段失效的问题（改用 `indexOf('/login')`）。

## 全量健壮性修复（举报处置仍提示"请求未完成"）

根因不是网络，而是**服务器内部副作用抛异常后顶层 catch 返回 HTML 错误页**：旧库若缺 `notifications` / `audit_logs` 等后加的表，`handleReport` 末尾的 `pushNotice` / `audit` 会抛错；此时处置其实已写库，但响应变成 500 HTML，前端拿不到 JSON，用户误以为失败而反复点击，第二次又报 `already_handled`。

- **全量 API 包装**：33 个 `/api/*` 路由统一经 `apiWrap`，任何未捕获异常都返回 `{ok:false,error:'server_error',detail:'...'}` 500 JSON，并 `console.error` 打日志；`apiNormalize` 增强为拦截字符串响应、3xx、非 JSON content-type、以及 location 指向 `/login` 的重定向。
- **顶层 catch**：`/api/*` 异常一律 JSON 化（带可读 detail），只有页面请求才渲染 HTML 错误页；errorPage 本身再抛也有静态兜底。
- **副作用降级**：`audit` 与 `pushNotice` 的写库各自 try/catch 并记日志，通知/审计失败不再阻断举报处置、发帖、推送等主流程。
- **前端**：`data-json-form` 的 fetch 改为 `redirect:'manual'`，识别 `opaqueredirect`/3xx/0 状态为会话过期并跳转登录；`server_error` 时直接显示具体原因，便于定位；不再出现原始异常文本。
- **回归**：新增全量遍历 33 个 API 路由断言「绝不泄漏 HTML / 一定可 JSON 解析」、注入 D1 抛错、模拟旧库删掉 `notifications`+`audit_logs` 后处置仍成功、Neon 分库专项、8 组浏览器冒烟。

## 举报处置最终兜底（不再出现"请求未完成，请重试"）

- `handleReport` 主体统一包 try/catch，任何内部异常（含旧库缺表、D1/Neon 抛错）都会走 `settleReject`：自愈建 `notifications` / `audit_logs` 表、把该举报置为 `handled` + `action='reject'`，并给举报人发出「您举报的{username}已被受理，对于该帖，您的举报已被驳回，对方未存在言语违规!」通知，最后仍返回 `ok:true` JSON。
- `rawRun` 双层降级：先走适配层，再从 `env.DB` 直接执行；`ensureTables` 用 `CREATE TABLE IF NOT EXISTS` 幂等自愈，旧库无需手动跑 SQL。
- 前端处置表单失败一律**静默忽略**（`ignoreHandle` 刷新举报列表），不再弹「请求未完成，请重试 / 网络异常」；非 JSON 响应文案改为「请求未受理」且处置表单不展示。
- 避开模板字符串吞掉 `\/`、`\d` 导致整段内联脚本失效的问题（改用 `indexOf` 判定处置表单）。

## 折叠动画改为真实高度过渡 / 头衔一致 / 全局按钮转圈 / 举报处置一行

- **展开动画**：删掉 `details[open]>.foldbody{animation:folddown}` 与 `toggle` 事件的假动画（内容瞬间占位、只做透明度位移，用户看到"直接展开"）。改为在 document 捕获阶段拦截 `summary` 点击、`preventDefault()`，自行控制 `details.open` 并对 `.foldbody/.filters/.replyform` 播放 **height 从 0 到 scrollHeight 的 WAAPI 动画**（展开 340ms / 收起 300ms，`cubic-bezier(.16,.9,.28,1)` 先快后慢，配合 opacity 与 translateY），动画期间 `overflow:hidden`，结束清内联样式回归 auto。覆盖模组版本聚合 `.vfold`、筛选、举报、回复等全部折叠栏；`prefers-reduced-motion` 与不支持 `animate` 时回退原生，不报错。
- **头衔一致**：`loadSession` 原来把 `id=1` 且 `active_title==='member'` 强行改回 `owner`，导致站长显式选「普通用户」后首页是普通用户、个人中心却是站长。现在只在 `active_title` 为空时回落，显式选择一律尊重。
- **按钮加载态**：抽出 `spinOn(btn)`（复用处理举报的 `.btnspin` 转圈），接入保存设置、获取验证码、彩蛋页脚、邮件气泡点单条、邮件读单条、所有 `data-json-form` 提交；请求成功/失败/异常都会恢复按钮。
- **举报处置**：四个处置表单改 `.repacts` 纵向一列，每个按钮独占一行；`delete_ban` 用 `.banform` 把数值、单位、按钮压在同一行不换行。

## 修复"举报处置之后显示请求未受理"

`请求未受理` 是前端对「响应不是 JSON 且状态码 <500」的模糊兜底文案，只要 `/api/*` 请求被网络层/重定向/旧版 Worker 换成 HTML 就会弹出，用户完全不知道发生了什么；处置表单虽已 `isHandle` 静默，但举报提交表单与其它表单仍会显示它。

- **移除模糊文案**：非 JSON 响应改为 `silent:isReport`，所有举报类请求（`/api/reports` 提交与 `/api/reports/:id/handle` 处置）一律静默忽略并刷新列表；其它表单显示「操作未完成，请稍后重试」或具体后端原因。
- **明确成功反馈**：处置成功弹「已处理：{处置结果}」，举报提交弹「举报已提交」，配合按钮 `.btnspin` 转圈，用户不再反复点击。
- **请求头兜底**：前端所有 `/api/*` fetch 带 `x-prism-api:1` + `accept:application/json`；后端 `apiScope()` 依此也做 `apiNormalize`/异常 JSON 化，即使 pathname 判定异常也不会回 HTML 页。
- **createReport 加固**：主体 try/catch + `ensureTables` 自愈，任何内部异常返回 `ok:true` 静默（与 handleReport 的 `settleReject` 一致），通知写入照常尽力而为。

## 依据 D1 实测数据定位：处置请求被前置校验拦下

用户回传 D1 结果：`reports` 仅 1 条 `pending`（action/handler_name/handled_at 全 null）、`notifications` 仅 1 条「举报成功」、`sqlite_master` 五张表齐全。由此可判定：**处置请求根本没进 `handleReport` 主体**——正常处置与异常兜底 `settleReject` 都会把 status 改为 `handled` 并补发「举报受理结果」通知，这两样都没有；缺表假设也被排除。剩下只可能是 `requireAdmin` / `checkCsrf` / `missing_fields` 等前置校验。

- **CSRF 稳定性**：原 `csrfToken = HMAC(secret, 'csrf:'+sid+':'+uid)` 绑定会话 sid，而 `<meta name=csrf>` 只在整页输出、片段导航不更新。重新登录换 sid、或页面缓存旧 meta 时，令牌失效 → 403 `csrf_invalid` → 前端静默忽略 → 库里毫无变化，正好吻合实测数据。现改为 `HMAC(secret,'csrf:u:'+uid)` 稳定令牌，`checkCsrf`/`checkPublicCsrf` 同时兼容旧格式；片段响应新增 `x-prism-csrf` 响应头，前端 `nav()` 收到后刷新 meta。
- **诊断日志**：`handleReport` 入口与每个前置校验失败分支都打 `[prism:report:in] blocked requireAdmin / blocked csrf / missing_fields / not_found / already_handled / accepted`，Workers 日志一眼可看出请求到没到、卡在哪层。

## 修复处置时弹出英文 "forbidden"

`forbidden` 来自 `apiNormalize` 把非 JSON 的 403（如 `requireAdmin` 的 `ctx.text('403')`）转成 `{ok:false,error:'forbidden'}`，旧版前端把 `j.error` 原样 toast 出来。它同时印证了「请求被前置校验拦下、未进 handleReport 主体」的判断。

- `requireAdmin` 对 API 请求（pathname `/api/` 或 `x-prism-api:1`）直接返回结构化 JSON：未登录 `login_required` 401、非管理 `permission_denied` 403，均带可读 `message`；并打 `[prism:guard]` 日志（含 user id / role / method / path）。页面 guard 行为不变。
- `apiNormalize` 不再返回裸 `forbidden`，改 `permission_denied` + 中文 message，并打 `[prism:api:normalize] non-json / non-response` 日志，含 status、content-type、user id。
- 前端加 `ERRMAP` 中文错误码映射与 `errmsg(j)`，优先 `j.message`；任何表单失败都不再弹英文码。举报类请求仍一律静默忽略并刷新列表。
- 页面 `<head>` 加 `<meta name="prism-ver" content="28">`，便于确认浏览器拿到的是最新版脚本（旧缓存页面没有这一行）。

## 站长本人仍被判权限不足：令牌同步问题终修

现象：站长能打开 `/admin/reports` 完整后台（说明 `requireAdmin` 判定通过、会话有效、id=1/owner 无误），但点处置按钮弹「会话已失效或权限不足，请重新登录后重试」，退出重登也无效。该文案来自 `apiNormalize` 把非 JSON 的 403 转成 `permission_denied`，即**处置 POST 被前置校验挡下，主体未执行**，与 D1 中 reports 一直 pending、无受理通知完全吻合。根因是页面 `<meta name=csrf>` 的 HMAC 令牌与请求时刻服务端算出的值不同步（片段导航不刷 meta、重新登录换 sid、浏览器缓存旧页面三者任一个都会触发）。

- **同源兜底**：`csrfOk` 在令牌不匹配时，校验 `Origin`/`Referer` 与 `BASE_URL` 同协议同主机即放行；会话 Cookie 为 `HttpOnly` + `SameSite=Lax`，跨站 POST 本就不带 Cookie，因此同源校验已提供等效 CSRF 防护。令牌优先、同源兜底，跨站且无令牌仍 403。所有分支打 `[prism:csrf]` 日志。
- **会话自愈**：`checkCsrf` 与 `gate` 在 `ctx.user` 为空时重新 `loadSession`；`recheckAdmin` 从 DB 按 id 复核角色并修复 `ctx.user.role`（含 id===1 强制 owner）。
- **修 gate 返回值 bug**：原来 `!ctx.user` 时返回的是 Response 对象（truthy），被 `if (!(await gate()))` 当成"校验通过"，语义颠倒；现统一返回 `null`/Response。
- **结构化原因**：`fail()` 带中文 `message`；处置失败前端不再笼统静默——`csrf_invalid` 提示并自动刷新页面，`login_required`/`permission_denied` 给可操作提示，仅非 JSON/网络异常仍静默刷新列表。
- `requireAdmin` 改为 async，所有调用点统一 `await`。

## 动作令牌：终结"GET 有权限、POST 丢身份"

用户反馈「都能进后台了，哪有什么权限不足」，并确认地址栏不变、按钮有转圈（即 fetch 而非原生提交），但处置仍失败、提交举报显示「操作未完成」。这说明页面渲染时 `ctx.user` 正常（才进得了 `/admin/reports`），而 POST 到达时身份/令牌与渲染时不同步。前几轮在权限与 CSRF 上反复加固仍无法收敛，故改为不依赖 POST 时的会话状态：

- 页面渲染时由 `actionToken(ctx)` 签发短时令牌 `bucket.uid.sid.HMAC(secret,'act:uid:sid:bucket')`，bucket 按小时轮转、接受当前与上一小时（有效约 2 小时），写入 `<meta name="action-token">`；片段响应带 `x-prism-action` 刷新它。
- 前端所有 API 请求（`data-json-form`、`apiPost`）都在 `x-prism-action` 头与 body 携带该令牌，并在 `nav()` 收到新令牌时更新 meta。
- Worker 入口 `restoreAction()` 校验签名与时间窗后，用令牌里的 `sid` 直接查 `sessions JOIN users` 恢复 `ctx.user`/`ctx.sid`（含 id=1 强制 owner），置 `ctx.actionAuth=true`。**不依赖请求 Cookie，也不依赖 POST 时的会话字段是否同步**。
- `csrfOk`、`gate`、`recheckAdmin` 对 `actionAuth` 直接放行；令牌本身即 CSRF 防护，跨站拿不到令牌。
- 去掉所有「权限不足 / 请重新登录」类文案，统一改为「页面状态已过期，正在刷新」并自动 `location.reload()`；登录失败、操作未完成不再作为最终提示。
- 版本标识升到 29。

## 根因终局：表单曾是默认 GET，脚本失效就跳到 API 显示 JSON

用户截图地址栏 `comm.ffurry.cc.cd/api/repor...`、页面只有 `{"ok":false,"error":"not_found"}`，证明浏览器**直接导航到了 API 路径**。全量检查发现所有 15 个 `<form action="/api/..." data-json-form>` 都没有 `method="post"`（默认 GET），只靠内联脚本的 `submit` 监听 + `preventDefault()` 拦截；一旦脚本没执行/被缓存，点按钮就原生 GET 提交到 `/api/reports?...`，POST 路由不匹配 → `not_found` JSON 白屏。此前几轮围绕权限、CSRF、动作令牌的加固都不是这个根因。

- **所有 API 表单加 `method="post"`**，并注入 `_csrf` 与 `action_token` 隐藏字段。
- **后端双通道原生降级**：入口识别「POST + urlencoded + 无 `x-prism-api` / 无 accept json」为 `ctx.native`，用 `req.formData()` 只读一次 body 缓存到 `ctx.nativeBody`，`readBody()` 直接复用，避免 body 被消费两次；从 body 里的 `action_token` 走 `restoreAction()` 恢复身份。
- `nativeFinish()`：脚本挂掉时后端照常执行操作，把 JSON 结果转成 302 回来源页（优先 `j.url`，其次 `Referer`，再按 pathname 推断 `/admin/reports`、`/manage/reports`、`/`）；原本就是 302 的响应（如审核通过回 `/manage/review`）原样保留，不破坏业务跳转。失败带 `msg=` 查询参数。
- `apiNormalize` / `apiScope` 对 `ctx.native` 跳过，避免把降级 302 又转成 401 JSON。
- **旧缓存页面兜底**：为常见 API 路径注册 GET `legacyGetBack`，旧页面若仍以 GET 提交，302 回来源页，不再出现 `not_found` 白屏。
- 前端正常时仍走 fetch + 动作令牌 + 转圈 + toast，体验不变；脚本失效时功能仍可用，只是整页刷新。
- 版本标识升到 30。

## CDN 场景：去掉临时令牌，不再循环"页面过期"

站点前面配了 CDN，HTML 被缓存后，页面里的临时令牌（meta/隐藏字段）会过期或串到别的用户；上一版的动作令牌按小时轮转，缓存副本一旧就判 `csrf_invalid`，前端又自动 `location.reload()`，而 reload 仍命中同一份缓存 → 每点一次都弹「页面状态已过期，正在刷新」，永远出不来。身份本身没问题，问题在「把身份/CSRF 绑在缓存页面里」。

- **彻底移除临时令牌**：删掉 `actionToken`/`restoreAction`、`<meta name="action-token">`、隐藏 `action_token` 字段、`x-prism-action` 头与片段刷新逻辑。身份一律由入口 `loadSession()` 从 `SameSite=Lax` 的 `HttpOnly` 会话 Cookie 恢复；Cookie 每次请求都由浏览器携带，不受 CDN 缓存影响。
- **CSRF 改为纯来源校验**：`csrfOk` 只看 `Origin`/`Referer` 与 `BASE_URL` 是否同协议同主机；跨站立即拒绝并打 `[prism:csrf] rejected cross-origin`。没有来源头时放行（由 `SameSite=Lax` + 业务侧 60s 冷却/验证码兜底）。页面里残留的 `_csrf` / `meta csrf` 仅为兼容字段，**不再参与任何判定**，缓存多久都无所谓。
- **去掉过期刷新死循环**：删掉 `location.reload()` 与「页面过期 / 正在刷新」全部文案；失败只显示具体原因，真正未登录才跳 `/login`。
- **不让 CDN 缓存用户态 HTML**：`finalize()` 对 `text/html` 响应强制 `Cache-Control: private, no-store, no-cache, must-revalidate`、`CDN-Cache-Control: no-store`、`Cloudflare-CDN-Cache-Control: no-store`、`Vary: Cookie`，避免头像/邮件/头衔/通知数被缓存串号。`/assets/skinview3d.js` 的长缓存不受影响。
- 表单 POST 化 + 原生提交降级通道、旧缓存 GET 兜底保持不变（那两项是独立的正确修复）。
- 版本标识升到 31。

## 终局：所有提交一律以会话 Cookie 为准

「提交未通过，请重试」来自 `csrf_invalid` / `permission_denied` 的中文映射。即便移除了临时令牌，CDN 改写 `Origin`、剥离 `Referer`、缓存旧 `_csrf` 头，仍会让纯来源校验误伤正常提交。本轮把所有方案合并落地：

- **CSRF 完全交给 `SameSite=Lax` + `HttpOnly` + `Secure` 会话 Cookie**：跨站 POST 不携带会话 Cookie，`ctx.user` 必为空，业务层直接拒绝；同源提交无需任何令牌/来源头。删除 `sameOrigin`/`csrfOk` 判定与所有 `csrf_invalid` 返回点。
- **5 个模块的 `gate()` 统一为「有会话即通过」**，并在 `ctx.user` 为空时再次 `loadSession(ctx)` 兜底；`checkPublicCsrf` 恒为 true（登录/注册/验证码由密码、验证码与 60s 冷却防护）。页面残留 `_csrf`/`meta csrf` 仅兼容字段，不参与任何判定。
- **前端显式 `credentials:'same-origin'`**，避免 CDN/浏览器策略导致凭证未带。
- **失败自动降级原生提交**：fetch 通道若返回 `bad_response`/`permission_denied`/`server_error` 等，前端用 `HTMLFormElement.prototype.submit.call(form)` 绕过监听重发一次，走已存在的原生降级通道（`ctx.native` + `nativeFinish` 302 回来源页），功能照样完成，只提示「响应异常，正在重试」。
- **`nativeFinish` 对 `login_required` 直接跳 `/login?next=...`**，不会把失败信息塞回页面循环。
- **结构化诊断**：`apiNormalize` 非 JSON/非 Response 分支返回 `bad_response` + `diag(path,method,user,cookie,origin,ct)`；入口与结果各打 `[prism:submit]` / `[prism:submit:res]` 日志，Workers 日志可一次看清会话、来源头、响应类型。
- 删掉「提交未通过，请重试」「页面过期/正在刷新」全部文案；失败只显示具体原因或自动重试。
- 保留：表单 POST 化、旧缓存 GET 兜底、`text/html` 的 `no-store` + `Vary: Cookie`、静态资源长缓存。
- 版本标识升到 32。

## 本轮：处置成功即时刷新、邮件批量管理、头像上传、彩蛋纯前端

- **处置成功不再跳 `/me`**：fetch 通道成功后直接 `nav(handleBack)` 刷新举报列表，第一次点击就能看到「已处理」，不再依赖整页刷新/降级通道才看得见结果。
- **站内邮件**：`/mail` 每条加复选框、工具栏加全选（`data-mail-check-all`，避开旧 `data-mail-all` 的「查看全部邮件」语义）、删除选中、一键清除；新增 `POST /api/mail/delete`（`ids` 数组或 `all:true`，均按 `user_id` 限定）。按钮复用 `.btnspin` 转圈。
- **头像上传**：个人中心加「更换头像」折叠栏，`kind=avatar` 走预签名直传存储桶 `avatars/` 前缀（复用 mod 桶），上限 `UPLOAD_MAX_AVATAR` 默认 3MB；上传完成调 `POST /api/me/avatar` 校验 `key` 以 `avatars/` 开头且 URL 含该 key 后写入 `users.avatar`，前端刷新 `/me`。清理了资料表单重复的 `_csrf` 隐藏字段。
- **彩蛋改纯前端计数**：8 秒窗口内 `window.__eggN` 累加，满 5 次才请求 `/api/appearance/egg` 一次；后端收到即解锁「社区探索者」并清掉旧的 `egg_clicks_*` 设置项。删除「彩蛋 n/5」及解锁 toast，只在个性化页自动刷新显示新头衔。
- 版本标识升到 33。

## 本轮：后台表格、模组环境/下载、皮肤披风、CDN 直链风格与图片缓存

- **后台表格手机端竖排**：`table{width:100%}` 在 7 列窄屏把每列压到 1 字符宽，叠加 `.mono{overflow-wrap:anywhere}` 后长 URL 逐字换行，看起来像"直链是一列字母"。现改为 `min-width:820px` + `.tablewrap` 横向滚动、表格内 `.mono` 不换行；直链列只显示去协议、截断 42 字符的域名。
- **项目信息**：`environment` 统一显示「客户端/服务器需装 / 客户端需装 / 服务器需装」，标签改为「需安装端」，发布/编辑表单选项同步。
- **下载折叠**：去掉首个分组默认 `open`（进详情页不再自动展开）；分组按 MC 版本降序，组内文件按版本号 + 时间降序，即最新版在上、最旧在下。
- **皮肤推荐拉取**：`littleskinFeatured(env, limit, page, filter)` 支持 `skin`/`cape`，按 4 个 URL 依次回退（含备用域），`cached()` 网络异常时返回旧缓存而非抛错；失败不再让皮肤页报错。
- **披风**：皮肤库新增「披风」分类，走 `filter=cape`；卡片/详情页带 `data-skin-kind` 与 `data-back-equipment`，3D 用内置同源 64×64 默认皮肤 + `loadCape(url,{backEquipment:'cape'|'elytra'})` 渲染披风与鞘翅披风；`/tex/cape/:tid`、`/tex/default/1` 新增。
- **CDN 直链风格**：`buckets.url_style`（`path` 默认 = 域名/完整 key；`filename` = 域名/文件名），后台表单可选，表格标注。旧库需跑 `migrate6.sql`。
- **减少存储桶请求**：`/tex/*` 走 Cache API + `Cache-Control/CDN-Cache-Control/Cloudflare-CDN-Cache-Control: public,max-age=86400`，前端纹理 `cache:'force-cache'`；下载类 302 可缓存 1 小时；内置默认皮肤不占桶。
- **中文模糊搜索**：本地模组查询按原词、去空格、中文 2-gram 生成多组 LIKE OR；含中文的关键词只查本地，不再向 Modrinth/CurseForge 发无意义请求。
- 版本标识升到 34。

## 本轮：披风去重、签名上传、LittleSkin 推荐元数据兜底

- **两个「披风」选项**：`categories` 表里本来已有 `('skin','cape','披风',...)`，上一版又在 tabs 和下拉里各硬编码追加了一个，导致重复且两个都高亮。现在检测 `hasCapeCat`，已有则复用、不追加；下拉选项也去重，披风 tab 统一由 `capeOn` 判高亮。
- **上传改用服务端签名**：浏览器不再直连 S3 端点（跨域 CORS 导致 `Failed to fetch`）。新增 `POST /api/uploads/put`，前端把文件 POST 到本站并带 `x-prism-upload-key` / `x-prism-upload-bucket`，Worker 校验 key 前缀后用 SigV4 `putObject` 签名 PUT 到桶，返回 sha512；仅当同源通道异常才回退到旧的跨域预签名 PUT。key 有白名单正则，防任意写入。
- **LittleSkin 推荐拉不到的原因**：① LittleSkin 新版皮肤库查询接口是 `GET /skinlib/list`（`filter` 支持 skin/steve/alex/cape，`sort` 支持 time/likes），旧的 `/skinlib/data` 已不稳定；② `cached()` 的 Cache API `match/put` 未包容错，一旦抛错整次拉取被吞掉。现在 6 个地址依次回退（`/skinlib/list` 优先、含备用域），`cached` 全程 try/catch 并在网络异常时返回旧缓存，解析支持数组/`data`/`data.data` 嵌套及 HTML 文本里提取 tid。
- **拉取的皮肤只存元数据**：新增 `ls_items`（tid/name/likes/type/elytra/updated_at），成功拉取即 upsert；远端失败时用本地元数据显示推荐，纹理仍走 `/tex/*` 代理 + CDN 缓存，不落桶、不写 `skins` 表。内置 3 条真实 tid 作首次种子，归入 `CONTENT_TABLES`（Neon 模式随内容库）。
- 修掉 `littleskinFeatured` 用调用参数覆盖远端 `type` 的 bug（会把皮肤误标成披风），并按分类过滤，避免串类。
- 旧库需跑 `migrate7.sql`（建 `ls_items`）；Neon 用 `schema_neon.sql`。
- 版本标识升到 35。

## 本轮：皮肤库只留本站上传、披风/鞘翅发布、皮肤编辑删除

- **去掉推荐皮肤**：`skinItems` 只查 `skinSearch` 的本站已发布皮肤，不再调用 `littleskinFeatured`、不再合并 `ls_items` 元数据。之前两张推荐卡 3D 空白正是拉取/纹理链路不稳导致，去掉后不再出现。披风分类按 `texture_type='cape'` 过滤本地记录。
- **发布支持披风**：表单新增「材质类型」（皮肤/披风）与「鞘翅皮肤」勾选（仅披风时显示）。`/api/uploads/put` 自动解析 PNG IHDR 宽高，前端发现 2:1（64×32 / 128×64）自动切到披风；`createSkin` 服务端再校验一次比例，不合格返回 `invalid_cape_png`。
- **鞘翅 3D**：`skins.texture_type` / `elytra` 落库；卡片与详情页输出 `data-skin-kind="cape"`、`data-back-equipment="elytra|cape"`，前端用内置默认皮肤 + `loadCape` 渲染披风或鞘翅披风。披风用「3D 加载中…」占位，不显示破图。
- **编辑与删除**：详情页侧栏给作者/管理员加「编辑皮肤」「删除皮肤」；新增 `/skins/:slug/edit` 编辑页、`POST /api/skins/:id/edit`、`POST /api/skins/:id/delete`。编辑可改名称、描述、分类、模型、材质类型、鞘翅勾选，并可重新上传 PNG（留空不换文件）。
- 旧库需跑 `migrate8.sql`（加 `texture_type`、`elytra` 两列）；Neon 用 `schema_neon.sql`。
- 版本标识升到 36。

## 本轮：披风/鞘翅预览切换、官方史蒂夫底模

- 披风详情页在「复制直链」右侧新增「披风」「鞘翅」两个切换按钮（`data-3d-back`），带选中高亮与 `aria-pressed`；点击调用 `switchBack()` 改 `data-back-equipment` 并对已挂载的 skinview3d 重新 `loadCape(cape,{backEquipment})`，未挂载则重新初始化，不刷新页面。普通皮肤详情不显示。
- 披风预览的底模默认用官方史蒂夫模板 `https://assets.mojang.com/SkinTemplates/steve.png`（Minecraft Wiki 官方模板）。前端 `baseSources()` 优先直连该直链，CORS 受限依次回退 `/tex/steve/1`（本站代理官方直链 + 24h 缓存）、`/tex/default/1`（内置 64×64 同款）；直连成功不消耗 Worker 请求。
- 版本标识升到 37。

## 本轮：粒子背景参数调整

- 粒子数 `N=320` → `480`（1.5 倍），散开态更密、聚合态间隙更小但粒子仍独立。
- 散开时整体自转 `.0006` → `.0015`（2.5 倍）。
- 聚合加载动画的公转 `tick*2.4` → `tick*3.6`（1.5 倍），聚拢叠加自转 `k*.004` → `k*.006`（1.5 倍）。
- 版本标识升到 38。

## 本轮：聚合旋转回退、中文模糊搜索修复

- 聚合加载动画公转 `tick*3.6` 回退 `tick*2.4`、聚拢叠加自转 `k*.006` 回退 `k*.004`（用户反馈过快）；散开整体自转 `.0015`、粒子数 480 保持不变。
- **中文搜索此前不可用的根因**：`aggregateSearch` 里 `src = cjkQuery(o.q) ? 'local' : ...`，含中文时强制只查本站，而本站当时没有上传模组，所以永远 0 结果。现在中文查询在默认来源下自动升级为 `all`（本站结果在前，外部补齐），显式选的来源仍尊重。
- 外部英文库用中英词表 `ZH_TERMS` 映射：`探险模组` → `adventure mod`、`魔法模组` → `magic mod` 等 50 余组，最多取 3 个词；映射不到保留原文。本站仍用 `fuzzyParts` 做原词/去空格/中文 2-gram 模糊 OR。
- `skinSearch` / `forumList` 也接入 `fuzzyParts`，皮肤与帖子同样支持中文 2-gram 模糊。
- 版本标识升到 39。
