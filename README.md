# 臻选生活日用商城

技术栈参考 CYM。手机商城和运营后台使用 Vue 3 与 Vite，API 使用 Node.js 与 Express，正式环境使用独立的 MySQL 8 数据库。本地未配置 MySQL 时，使用独立 SQLite 文件方便运行和验证。业务规则见 [设计方案](docs/设计方案.md)。

## 本地启动

需要 Node.js 22.13 或以上与 Corepack。将 `.env.example` 复制为项目根目录的 `.env`，设置至少 6 字符的 `ADMIN_PASSWORD`。如需在 API 重启后继续使用现有登录会话，可设置至少 32 字符的随机 `JWT_SECRET`。

```powershell
corepack pnpm install
corepack pnpm dev
```

- 手机商城由 `http://127.0.0.1:3211` 提供。
- 运营后台由 `http://127.0.0.1:3212` 提供，默认管理员名为 `admin`。
- API 由 `http://127.0.0.1:3200/api` 提供。

通过后台「用户管理」创建首批用户，首批账号的上级手机号可留空。给账号发放产品券后，在商城登录并下第一单。该账号的会员或门店身份生效后，其他用户才可用其手机号注册绑定。

本地 SQLite 默认文件为 `data/axsh.sqlite`。配置 MySQL 时，先创建专用空数据库和数据库账号，再设置 `DB_HOST`、`DB_PORT`、`DB_USER`、`DB_PASSWORD`、`DB_NAME`。API 首次启动会创建表。开发模式默认只监听本机，生产环境要为两个站点配置 HTTPS 和同源 `/api` 转发，并设置 `NODE_ENV=production`。

## 测试与构建

```powershell
corepack pnpm test
corepack pnpm build
```

构建产物位于 `packages/h5/dist` 和 `packages/admin/dist`。

生产地址、服务目录和发布流程见 [生产部署](docs/生产部署.md)。生产后台的构建资源位于 `/admin/`，本地开发仍可使用后台端口的根路径。

Android 源码在 `packages/android`，构建、签名及 APK 发布见 [Android 发布](docs/Android发布.md)。
