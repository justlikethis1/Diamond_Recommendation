# GEMDROP · Discover / Find

一个可在本机完整展示的钻石首饰 demo，使用 Flask、SQLite、Pillow 和原生 HTML / CSS / JavaScript。

**核心闭环：商品主题 → Discover / Find → 免费演示预订 → 邀请朋友共同预订同款 → 解锁样例价格 → 双看板反馈。**

无需大模型密钥也能完成上述流程。商品图片、价格、箱规和档位均为固定样例；曝光、喜欢、收藏和预订从零开始，由真实演示操作产生。不付款、不发货、不承诺成团或最佳购买时机。

## 三处 AI，明确区分来源

| 场景 | 无需接口的展示能力 | 可选大模型按钮 |
| --- | --- | --- |
| B2B 商品标签 | 九款样例标签与三组固定主题，输出分组 JSON | 选择1–9款样例商品，识别可见风格、色调、轮廓和搭配场合 |
| B2C Discover | 右滑喜欢、左滑跳过、收藏，更新多元标签权重与 GEM ID | 将实际选择的匿名标签权重整理为偏好摘要，提供对应依据 |
| B2C Find | 按类型及未解锁价格严格过滤，标签与偏好参与排序，最多三款 | 对已经筛选的候选排序并解释；不允许增加商品或修改预算与价格 |

这是 API 辅助的选择摘要，不是专属模型训练或心理测评。商品视觉标签单独展示，不覆盖固定主题、价格或条款。真实接口未联调，延迟与准确率不作保证。

三个按钮均需单独确认本次数据上传。只发送界面说明中的数据，不发送浏览器标识；Find 不发送原始需求文本，供应商标签不发送客户照片、成本或预订记录。同组结果仅在当前页面内存复用，数据变化后旧结果不再使用。接口错误明确显示，**不会用本地结果伪装 AI 成功，也不会阻塞本地浏览与预订。**

## 3 分钟展示流程

1. 首页进入「供应商工作台」，九款全选，点击「查看主题分组」，展示三个 Drop 与 JSON；初始曝光、喜欢、预订均为零。
2. 回首页确认说明，进入 **Discover**，探索任一 Drop，滑动或点击喜欢、收藏；打开「我的偏好与预订」，展示更新后的 GEM ID。
3. 对某款点击「免费预订」，再点「邀请朋友一起预订」，分享或复制文案与同款链接。
4. 在同一台电脑的另一个浏览器 / 独立浏览器会话打开邀请链接，确认说明后直接看到同款。再预订一份，两个浏览器同步人数，达到样例箱规后显示对应价格；取消后重新计算。
5. 切换 **Find**，输入 `送姐姐的生日礼物，预算5000元，简约耳饰`，展示预算内候选与筛选依据。可选展开大模型匹配分析。
6. 供应商看板查看聚合曝光、喜欢、想要率、收藏和当前预订。展示结束可点击「重置演示计数」，清空全部会话的兴趣与预订；保留目录和同意状态。

### 邀请营销

用户邀请朋友参与**同款**共同预订，而非砍价、返佣或自动群发。每个匿名浏览器每款一份，喜欢 / 收藏不计入预订。不同 SKU 不混凑箱规，取消可能让当前价格回升。邀请链接只包含商品 ID，不包含用户或偏好标识。

当前仅监听本机，`127.0.0.1` 邀请链接只能在同一台电脑打开。**推送 GitHub 不等于部署成公开网站**；没有宣称完成真实手机访问或多人购买。要发给朋友的手机，需另行配置公开部署、HTTPS、访问控制及共享存储。

## 双看板

- **客户看板**：多元偏好、可选 AI 摘要、本浏览器的免费演示预订及继续查看入口。
- **供应商看板**：按商品聚合的曝光 / 喜欢 / 收藏 / 当前预订及样例箱规，不展示匿名身份或个人画像。
- 想要率 = 喜欢曝光数 / 曝光数。没有曝光显示 `—`，不据此宣称市场需求。预订不是销售，不估算真实收入或利润。
- 大约每3秒同步当前页面；访问者数量为本机演示会话，不是去重真人数或已付款人数。

## 启动

需要 Python、Flask 与 Pillow。已有依赖则直接启动；缺少依赖时安装：

```powershell
Set-Location F:\Diamond_Recommendation\diamond-studio
python -m pip install Flask Pillow
python app.py
```

打开 [http://127.0.0.1:5050/](http://127.0.0.1:5050/)。停止服务可在运行窗口按 `Ctrl+C`；如端口占用，请先停止本项目旧服务。此版本仅为本机 demo，不适合直接暴露到公网。

SQLite 自动创建于 `instance\gemdrop.sqlite3`。`.gitignore` 忽略 `instance`、`.env` 和缓存；不要提交数据库、上传照片或密钥。

### 可选 DPSKAPI 配置

三处 AI 及个人照片分析共用进程环境变量 `DEEPSEEK_API_KEY`，后端使用 `deepseek-flash` 的视觉与 JSON 接口。**服务不会自动读取 `.env`。**

1. 将 [.env.example](.env.example) 复制为 `.env`，填写 `DEEPSEEK_API_KEY=`，不加引号、不打印或提交密钥。
2. 在启动服务的同一个 PowerShell 窗口加载：

```powershell
Copy-Item .env.example .env
# 填写 .env 后执行：
& {
    $entries = @(Get-Content -LiteralPath .env | Where-Object { $_ -match '^DEEPSEEK_API_KEY=' })
    if ($entries.Count -ne 1) { throw '.env 中必须且只能有一行 DEEPSEEK_API_KEY=' }
    $key = $entries[0].Substring('DEEPSEEK_API_KEY='.Length).Trim()
    if ([string]::IsNullOrWhiteSpace($key)) { throw '请先填写 API 密钥' }
    $env:DEEPSEEK_API_KEY = $key
}
python app.py
```

只在首次创建时执行 `Copy-Item`，不要覆盖已填写的配置。修改环境后须重启服务。没有配置时可选按钮明确报错，本地 demo 仍正常使用。

## 接口与结构化结果

三处 AI 均使用 `POST /api/ai/<kind>`，`kind` 为 `stock`、`profile` 或 `match`。请求必须提供 `consent: true`；profile / match 还需本匿名会话已确认数据说明。

| kind | 请求内容 | analysis 的严格字段 |
| --- | --- | --- |
| stock | `ids`：1–9个不同的现有商品 ID | `items`：每款 `{id,style,metal,texture,occasion,summary}` |
| profile | 不接受客户端自报偏好，服务从数据库读取实际标签权重 | `{title,summary,style,evidence}`，每条 evidence 为 `{tag,reason}` |
| match | `ids`：1–3款；`answers`：`category,maxBudget,style,occasion` | `matches`：完整候选集合，每条 `{id,reason}` |

统一成功外壳：

```json
{
  "schema_version": 1,
  "source": "model",
  "kind": "match",
  "analysis": {
    "matches": [{ "id": "design-6", "reason": "说明明确的类型、预算和风格匹配依据。" }]
  }
}
```

JSON 模式不保证业务结构。后端和前端都校验字段、枚举、长度及商品 / 偏好依据；未知、重复、缺失商品以及超预算候选被拒绝。无效结果不进入排序。

共享数据使用 `/api/commerce/state`、`consent`、`events`、`reserve`、`dashboard` 与 `reset`。写操作要求本机同源 Origin。匿名 cookie 为 HttpOnly / SameSite=Lax；不是生产身份系统。

### 可选照片与问卷

Discover / Find 都可跳过照片，完成八个简短问题。首页说明统一使用“会上传至大模型”，用户明确继续后才上传；仅提交有权使用的照片。

每种照片最多一张、每张8 MB、总计25 MB。服务去除元数据并缩放至最长边512px，转换 JPEG（质量80），不主动持久化个人照片。照片仅描述可见搭配线索，不推断身份、人格、身高、体重或指围。第三方处理请参阅 [开放平台隐私政策](https://cdn.deepseek.com/policies/zh-CN/deepseek-open-platform-privacy-policy.html)。

个人照片成功结构为：

```json
{
  "schema_version": 1,
  "observations": { "hand": "可见轮廓观察", "face": null, "body": null },
  "style": "unknown",
  "design_scale": "delicate",
  "ring_shape": "elongated",
  "suggestion": "搭配灵感，不是鉴定结论"
}
```

未上传的观察必须为 `null`。问卷优先于照片风格；照片在答题时后台分析，结果失败或等待过久可直接点击「不等待照片，仅使用问卷」。切换体验或更换数据隔离旧响应。

### 请求可靠性

- 大模型上游请求及一次空白重试共用35秒检查预算，每次 socket 等待最多20秒；DNS 等底层操作不保证严格墙钟上限。
- 前端45秒停止等待。只有空白 JSON 最多自动重试一次，其他错误手动重试。
- 响应最多32 KiB，拒绝重复 JSON 字段、非法常量、截断及无效结构。
- 失败返回 `error` 和 `code`，不转发密钥或上游错误正文。常见码：`NOT_CONFIGURED`、`INVALID_CONFIGURATION`、`INVALID_INPUT`、`RATE_LIMITED`、`ANALYSIS_TIMEOUT`、`CONNECTION_FAILED`、`INVALID_RESPONSE`。
- AI 网络调用不持有共享数据库事务锁，不阻塞其他浏览器的预订写入。取消本地等待不能撤回已发送的数据或保证远端停止处理。

## 已取消的功能

不保留库存 CSV 导入、任意商品上传、embedding 聚类、国家需求 / 销量预测、虚假倒计时、市场行情图、利润估算、付款、发货或自动营销入口，避免未验证功能影响展示。原下载模型与个人数据集不属于本 demo 的上传内容。

## 测试

后端测试无需启动服务：

```powershell
python -m unittest test_app test_commerce -v
node --check app.js
```

完整浏览器测试需要 Python Playwright 和 Chromium，缺少时安装：

```powershell
python -m pip install playwright
python -m playwright install chromium
python -m unittest test_app test_commerce test_browser -v
```

浏览器测试自动启动随机本机端口与临时 SQLite，不占用5050、不修改展示数据。所有大模型请求使用 mock；不读取实际密钥、不上传真实照片或验证真实接口效果。

目前 **52 项通过**：21项照片接口、14项共享数据与三处 AI、17项浏览器使用测试。覆盖邀请同款、双浏览器联动、价格回算、路由、接口失败与320 / 390 / 768px 布局。范围与限制见 [测试报告](TEST_REPORT.md)。
