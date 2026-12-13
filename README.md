# Prism MC

单 Worker 的 Minecraft 社区：论坛发帖、模组库（Modrinth / CurseForge / 本地上传）、皮肤库（S3 上传 / LittleSkin API）、双 OAuth 登录、完整后台。Cloudflare Workers + D1 + 任意 S3 兼容存储桶，无需 R2 与 Pages。

## 部署

```bash
./deploy.sh
```

脚本会创建 D1、执行 `schema.sql`、写入 secrets、首次部署后回写 `BASE_URL` 再部署一次。`.secrets` 内含会话与加密主密钥，`deploy.sh` 内含 OAuth 密钥，二者均不要提交到公开仓库。

手动部署时：

```bash
npm install
npx wrangler d1 create prism-db
# 把返回的 database_id 填进 wrangler.toml
npx wrangler d1 execute prism-db --remote --file=./schema.sql
npx wrangler secret put SESSION_SECRET
npx wrangler secret put MASTER_KEY
npx wrangler secret put AUTH_CLIENT_SECRET
npx wrangler secret put LITTLESKIN_CLIENT_SECRET
npx wrangler secret put CURSEFORGE_API_KEY
npx wrangler secret put ADMIN_IDS
npx wrangler secret put INTERNAL_TOKEN
npx wrangler deploy
```

`BASE_URL` 必须与实际访问域名一致。两个 OAuth 应用需要登记回调：

- `https://<你的域名>/auth/callback/authlogin`
- `https://<你的域名>/auth/callback/littleskin`

`ADMIN_IDS` 填外部账号 ID（逗号分隔，可带 `authlogin:` / `littleskin:` 前缀），首次登录后即为管理员；也可在后台用户管理里改角色。

## 存储桶

后台「存储桶」可添加任意数量的 S3 兼容桶，分别用于模组与皮肤，可设默认桶。密钥以 AES-GCM 加密后存 D1。`public_base_url` 填写桶的公开 CDN 域名后，下载为真正直链；留空则自动签发有时效的预签名 URL。上传统一走预签名 PUT，文件不经过 Worker。

## 接口

- `GET /api/mods/search?source=local|modrinth|curseforge|all&q=&category=&loader=&version=&page=`
- `GET /api/mods/categories`
- `GET /api/skins/search`
- `GET /api/external/:source/:id`
- `POST /api/uploads/presign`、`POST /api/mods`、`POST /api/mods/:id/files`、`POST /api/skins`
- `GET /d/mod/:fileId`、`GET /d/skin/:id`
- `GET /api/littleskin/skin/:name`、`/api/littleskin/raw/:id`、`/api/littleskin/textures/:hash`、`/api/littleskin/csl/:name`
- `GET /textures/:hash`、`/raw/:id.png`、`/skin/:name.png`、`/cape/:name.png`、`/csl/:name.json`、`/api/yggdrasil`
- `POST /internal/oauth/code`（供 service binding 调用）

## 后台

`/admin`：概览、用户、分类、帖子、模组、皮肤、存储桶、站点设置、审计日志。所有写操作带 CSRF 校验与审计记录。

## Service Binding

其他 Worker 绑定本项目后可直接提交授权码：

```toml
[[services]]
binding = "PRISM"
service = "prism"
```

调用 `PRISM.fetch('https://internal/internal/oauth/code', { method:'POST', body: JSON.stringify({ provider, code, state, next }) })`，响应会写入会话 Cookie。设置 `INTERNAL_TOKEN` secret 后需在请求头带 `x-internal-token`。
