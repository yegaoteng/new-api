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
npx wrangler deploy
```

`BASE_URL` 必须与实际访问域名一致。两个 OAuth 应用需要登记回调：

- `https://<你的域名>/auth/callback/authlogin`
- `https://<你的域名>/auth/callback/littleskin`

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

