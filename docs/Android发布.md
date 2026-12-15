# 臻选生活 Android App

App 采用 Kotlin 和 WebView，加载臻选生活正式商城。包名为 `cn.com.maishikeji.axsh`，首版为 `1.0.0`，最低 Android 7.0（API 24）。商城 HTTPS 页面负责订单与业务逻辑；壳层提供推广二维码、扫码、系统分享、返回及网络错误提示。邀请链接只包含上级手机号，现有服务端推荐资格和账号绑定规则照常校验。

下载地址为 `https://axsh.maishikeji.com.cn/download`。Nginx 从 `/srv/axsh/downloads/axsh-android.apk` 返回安装包。Android App Links 使用 `/.well-known/assetlinks.json` 关联官网与正式签名。

## 本地构建和验收

1. 在 `packages/android/local.properties` 配置 Android SDK，使用 Android Studio JBR 或 JDK 17 以上。工程固定 AGP 8.7、Kotlin 2.0.21、Gradle 8.9 和 Android SDK 34。
2. 在 `packages/android/signing.properties` 配置 `storeFile`、`storePassword`、`keyAlias`、`keyPassword`。臻选生活使用独立签名。签名文件与密码仅在本机保管，更新 App 时继续用相同包名和签名并递增 `versionCode`。
3. 运行 `packages\android\gradlew.bat -p packages/android :app:testDebugUnitTest :app:assembleRelease --offline`。用 SDK 的 `aapt dump badging` 和 `apksigner verify --print-certs` 核对生成物。
4. 发布签名 APK，校验公网下载的 SHA-256 和官网数字资产关联。真机需单独检查安装、首次打开、登录、二维码和系统返回。
