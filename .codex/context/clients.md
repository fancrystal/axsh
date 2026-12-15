# 客户端检查入口

- H5 和 Android WebView 共用 packages/h5/src/App.vue。导航为首页、团队、订单、我的。普通注册填写上级手机号，邀请入口使用 ref 手机号。两种入口都检查注册页右上角返回登录。
- 原生推广二维码和扫码见 MainActivity.kt、ReferralScanActivity.kt、SitePolicy.kt。检查竖屏、退出、拒绝权限、扫码回填及返回。安装包与签名见 docs/Android发布.md。
- 商品卡片、升级弹窗、团队身份、我的、历史订单与账户流水联动检查。零售邮寄地址可回填并编辑。抽奖位于我的，保留转针动画，用户界面隐藏批次累计收益说明。
- 管理端检查 App.vue、Dashboard.vue、DrawSettings.vue，共享身份和金额格式见 packages/shared/format.js。订单按履约方式查阅，购买成功后无需后台确认。
