# GEMDROP · Discover / Find

一个可在本机完整展示的平价时尚首饰 demo，使用 Flask、SQLite、Pillow 和原生 HTML / CSS / JavaScript。九款彩色石饰风格样例价格为 **20–100 美元**。

**当前展示：商品主题 → Discover / Find → 设计偏好与搭配分析 → 聚合兴趣反馈。**

客户页面开放免费预订、取消、邀请与价格解锁：同一款设计参与人数越多，样例价格越低；达到样例箱规即视为足够一箱，可跨浏览器共享。邀请链接只包含商品 ID。预订不是销售，不收款、不发货，也不锁价。供应商看板在兴趣指标之外显示各款当前预订与箱规。

首页只保留简短的个性化推荐同意文字与站内隐私说明；“会上传至大模型”的照片说明放在实际上传步骤，不向用户展示长篇开发说明。目录加载完成前禁用授权控件；勾选或取消勾选不会删除记录，只有点击「撤回授权并清除偏好」才执行撤回。

无需大模型密钥也能完成上述流程。商品图片是授权素材，名称、价格和标签为示意，并非实际可售商品；不鉴定图片中的宝石或金属材质。箱规和档位亦为固定样例；曝光、喜欢、收藏和预订由真实演示操作产生。不付款、不发货、不承诺成团或最佳购买时机。

**阅读导航：** [启动](#启动) · [展示步骤](#3-分钟展示流程) · [Find 输入](#find-输入规则) · [项目结构](#项目结构) · [隐私](#隐私与数据生命周期) · [排错](#常见问题) · [测试](#测试)

## 当前功能与边界

| 部分 | 当前可展示的内容 |
| --- | --- |
| 商品与主题 | 九款固定彩色时尚首饰样例（戒指、项链、耳饰、手链），按主风格分成三个 Drop；无商品导入 |
| Discover | 浏览、喜欢、跳过、收藏与多元设计偏好；不是人格或 MBTI 测评 |
| Find | 类型与预算硬筛选，风格、场合及已有偏好参与排序，最多展示三款 |
| 照片与问卷 | 可跳过照片，用八题问卷完成搭配报告；照片分析需要可选 API，线索经用户确认后才用于排序 |
| 客户与供应商看板 | 客户看个人偏好，供应商只看聚合兴趣；统计不是销量预测 |
| 预订与解锁 | 免费预订、取消、邀请同款、人数与样例价格档位；预订不是销售，不收款不发货 |

## 三处 AI，明确区分来源

| 场景 | 无需接口的展示能力 | 可选大模型按钮 |
| --- | --- | --- |
| B2B 商品标签 | 九款样例标签与三组固定主题，输出分组 JSON | 选择1–9款样例商品，识别可见风格、色调、轮廓和搭配场合 |
| B2C Discover | 右滑喜欢、左滑跳过、收藏，更新多元标签权重与 GEM ID | 将实际选择的匿名标签权重整理为偏好摘要，提供对应依据 |
| B2C Find | 按类型及未解锁价格严格过滤，明确条件优先，最多三款 | 只解释已筛选候选，不改变顺序、商品、预算或价格 |

这是 API 辅助的选择摘要，不是专属模型训练或心理测评。商品视觉标签单独展示，不覆盖固定主题、价格或条款。真实接口未联调，延迟与准确率不作保证。

三个按钮均需单独确认本次数据上传。只发送界面说明中的数据，不发送浏览器标识；Find 不发送原始需求文本，供应商标签不发送客户照片、成本或预订记录。同组结果仅在当前页面内存复用，数据变化后旧结果不再使用。接口错误明确显示，**不会用本地结果伪装 AI 成功，也不会阻塞浏览与基础推荐。**

## 3 分钟展示流程

1. 首页进入「供应商工作台」。如需从零演示，先点击「重置演示计数」；它会清空所有会话的兴趣与保留预订，不删除目录或撤回授权。九款全选，点击「查看主题分组」，展示三个 Drop 与 JSON。
2. 回首页确认偏好使用，进入 **Discover**，探索任一 Drop，滑动或点击喜欢、收藏；点击「免费预订」，展示人数与样例价格档位；打开「我的设计偏好」，展示更新后的 GEM ID 与本浏览器预订。
3. 切换 **Find**，输入 `送姐姐的生日礼物，预算5000元，简约耳饰`，展示预算内候选与筛选依据。可选展开大模型搭配分析。
4. 可选进入照片与问卷步骤；照片可以跳过，完成问卷后展示搭配报告。
5. 供应商看板查看聚合曝光、喜欢、想要率、收藏、当前预订与箱规。展示结束可点击「重置演示计数」，清空演示数据。

没有接口密钥时，不必点击 AI 按钮。照片步骤不上传文件、依次跳过题目，也能完成问卷报告与匹配。服务重启不会自动清空 SQLite 计数。

### 预订与邀请

以下为当前展示的预订规则：用户邀请朋友参与**同款**共同预订，而非砍价、返佣或自动群发。每个匿名浏览器每款一份，喜欢 / 收藏不计入预订。不同 SKU 不混凑箱规，取消可能让当前价格回升。邀请链接只包含商品 ID，不包含用户或偏好标识。

当前仅监听本机，`127.0.0.1` 邀请链接只能在同一台电脑打开。**推送 GitHub 不等于部署成公开网站**；没有宣称完成真实手机访问或多人购买。要发给朋友的手机，需另行配置公开部署、HTTPS、访问控制及共享存储。

## 双看板

- **客户看板**：多元偏好、可选 AI 风格摘要与本浏览器的免费预订列表。
- **供应商看板**：按商品聚合的曝光 / 喜欢 / 想要率 / 收藏，以及各款当前预订量与样例箱规；不展示匿名身份或个人画像。
- 想要率 = 喜欢曝光数 / 曝光数。没有曝光显示 `—`，不据此宣称市场需求。预订不是销售，不估算真实收入或利润。
- 大约每3秒同步当前页面；曝光和兴趣按浏览器曝光事件计数，不是去重真人数或已付款人数。
- 商品同步和看板刷新会丢弃被新写入或新请求取代的旧响应，避免覆盖刚记录的偏好或恢复已重置的计数。

## Find 输入规则

Find 是有限关键词解析，不是任意自然语言理解。推荐使用下方四个明确选项；文本中识别到的条件优先于相应选项，其他词句不自动生成新条件。

| 输入 | 支持的格式或关键词 |
| --- | --- |
| 预算 | `预算50美元`、`预算$50`、`上限50`、`budget 50`、`USD 50`、`$50`、`50美元`；金额最终须为1–1,000,000美元的整数 |
| 类型 | 戒指 / `ring`，项链 / 吊坠 / `necklace`，耳饰 / 耳环 / 耳钉 / `earring(s)`，手链 / 手镯 / `bracelet(s)` |
| 风格 | 简约 / 极简 / `minimal`，浪漫 / 温柔 / `romantic`，个性 / 醒目 / `bold` |
| 场合 | 生日 / 纪念 / 求婚 / 婚礼 / `birthday` / `anniversary`，日常 / 通勤 / `daily`，聚会 / 出游 / `party` |

不支持其他货币换算、中文数字预算、预算区间、否定条件或复杂组合语义。人民币、港币、多个不同预算、冲突类型和不完整数字会明确报错；复杂需求请清空文本，使用选项。没有合格候选时显示空态，不拿超预算商品兜底。问卷预算上限为 $40、$70、$100 或不限，低于上限的商品也符合条件。

## 项目结构

| 文件或目录 | 职责 |
| --- | --- |
| [app.py](app.py) | Flask 服务、静态资源、API 校验、图片处理与大模型调用 |
| [commerce.py](commerce.py) | SQLite 初始化、授权、曝光与兴趣事件、偏好及聚合统计 |
| [catalog.json](catalog.json) | 九款固定样例的初始数据；只有新建数据库时导入 |
| [index.html](index.html) / [style.css](style.css) | 页面结构、主题及响应式样式 |
| [app.js](app.js) | 原生 JavaScript 路由、交互、同步、照片任务与 AI 缓存 |
| [assets/jewelry/](assets/jewelry/) | 本地样例商品图片，不依赖外部图片服务 |
| [.env.example](.env.example) / [.gitignore](.gitignore) | 空密钥模板与敏感数据、缓存忽略规则 |
| `instance\gemdrop-fashion.sqlite3` | 新款演示的本机数据库，不提交；旧 `gemdrop.sqlite3` 单独保留 |
| [test_app.py](test_app.py) / [test_commerce.py](test_commerce.py) / [test_browser.py](test_browser.py) | 照片接口、共享数据 / AI、浏览器回归测试 |
| [TEST_REPORT.md](TEST_REPORT.md) | 实际验证范围与结果 |

基础数据流：样例目录 → SQLite → Discover / Find → 实际兴趣事件 → 个人偏好与供应商聚合。可选 AI 只提供单独的分析参考，不取代基本筛选。

## 图片来源

以下为 [Pexels 免费素材许可](https://www.pexels.com/license/)下的示意照片，已压缩到本地；图片用于展示视觉风格，不是商品货源、实际库存或价格证明。请勿据图片宣称材质、宝石种类或购买渠道。

| 样例 | 素材来源 |
| --- | --- |
| 彩线戒指 | [Colorful Stackable Rings](https://www.pexels.com/photo/colorful-stackable-rings-in-studio-setting-29967978/) |
| 蓝调戒指 | [Rings with Gemstones](https://www.pexels.com/photo/rings-with-gemstones-14930282/) |
| 趣色戒指 | [Colorful Gemstone Rings](https://www.pexels.com/photo/colorful-gemstone-rings-on-hand-with-gold-bracelet-32382386/) |
| 森绿戒指 | [Silver Ring with Green Gemstone](https://www.pexels.com/photo/elegant-silver-ring-with-green-gemstone-32786083/) |
| 甜色项链 | [Gemstone and Pearl Pendant](https://www.pexels.com/photo/elegant-gemstone-and-pearl-pendant-jewelry-34444134/) |
| 彩点耳饰 | [Gold Hoop Earrings](https://www.pexels.com/photo/elegant-gold-hoop-earrings-with-colorful-gemstones-38940741/) |
| 海色手链 | [Blue Green and Silver Beaded Bracelet](https://www.pexels.com/photo/blue-green-and-silver-beaded-bracelet-10029919/) |
| 夜光项链 | [Silver Pendant with Colorful Gemstones](https://www.pexels.com/photo/elegant-silver-pendant-with-colorful-gemstones-39326362/) |
| 花漾耳饰 | [Earrings with Colorful Details](https://www.pexels.com/photo/close-up-of-a-pair-of-earrings-with-colorful-details-and-pearls-22821354/) |

原始 [jewelry-recommendation-ai](https://github.com/ibtisam-12/jewelry-recommendation-ai) 下载内容与本 demo 分开保留。网页核心**没有加载其 `.pkl` 模型或个人照片训练集**，没有训练专属模型；不要把当前规则推荐描述为原模型已经完成的推理效果。

## 代码职责与状态边界

- `commerce.py`：SQLite 事务、授权、兴趣事件、偏好和聚合统计。同一曝光的重复同类选择幂等，相反选择明确返回 HTTP 409；收藏单独记录。
- `app.py`：HTTP 输入校验、图片处理、大模型传输与结果校验；网络调用不持有数据库事务。
- `app.js`：路由、页面状态与交互。兴趣操作绑定原曝光，离开卡片后不再提交尚未发送的选择，也不让旧响应更新新页面。
- 每款商品只按最近一次喜欢 / 跳过和一次收藏计算偏好，分别为 `+1` / `-0.25` 和 `+1.5`；重复浏览同款不重复叠加，事件计数仍反映实际操作次数。跳过可降低相关设计的排序，不永久排除商品。
- 严格筛选类型和预算后，风格 / 场合 / 金属色匹配分别计 3 / 2 / 4 分；历史偏好按每个标签限制在 `[-1,1]` 后取平均再除以 4，总贡献为 `[-0.25,0.25]`。用户确认后的照片线索每项加 `1/12`，最多 `0.25`。辅助信号之和不能盖过一分明确条件；同分按目录顺序排列。
- Find 不把不完整数字片段当作预算；匹配 AI 的缓存签名同时包含筛选条件与实际偏好，收藏等操作改变偏好后不会采用旧分析。
- 匹配 AI 只补充理由；前后端都按原候选顺序显示，即使返回乱序也不改变排序、不重置已完成的喜欢 / 收藏，也不重复记录曝光。
- 偏好变化后，过期 AI 理由会从分析面板和商品卡同时移除；商品勾选变化时也立即清除旧标签展示，不等待轮询。理由更新复用原位更新函数，不重建曝光或清除收藏状态。
- 首页勾选是待提交输入；照片继续操作读取已保存的授权，不因未提交的取消勾选而静默跳过。授权更新期间不会开始新的照片分析。
- 照片与问卷是一轮新的匹配，以本轮问卷答案为准，不自动继承之前的 Find 文本；需要保留预算或类型时请在问卷中选择。Find 结果页会显示本轮问卷条件，不沿用旧搜索说明。
- 明确撤回及同浏览器其他标签页撤回后的同步，都会清空当前偏好、个人分析缓存和照片预览，并将未授权页面引导回首页。撤回前的分析即使在重新授权后返回，也不会恢复旧结果；无法撤回大模型服务已经接收的数据。
- 照片任务完成、失败或取消时，报告入口统一恢复正常状态；在分析期间离开页面不会导致返回后仍显示等待，也不会在其他页面自动跳转。

## 启动

需要 Python、Flask 与 Pillow；SQLite 和网络传输使用 Python 标准库。**基础使用不需要 Node.js、npm、前端构建或 Playwright。**

本机已验证环境：Python 3.13.14、Flask 2.0.0、Pillow 12.1.1；测试使用 Playwright 1.58.0 / Chromium 与 Node.js 24.13.0。这是实际测试环境，不是最低版本或所有版本组合的支持承诺。

Windows PowerShell 中进入网页项目目录并启动；下载到其他位置时替换第一行路径：

```powershell
Set-Location F:\Diamond_Recommendation\diamond-studio
python app.py
```

只有出现缺少 Flask 或 Pillow 的导入错误时，使用启动服务的同一个 Python 安装：

```powershell
python -m pip install Flask Pillow
python app.py
```

打开 [http://127.0.0.1:5050/](http://127.0.0.1:5050/)。停止服务可在运行窗口按 `Ctrl+C`；如端口占用，请先停止本项目旧服务。此版本仅为本机 demo，不适合直接暴露到公网。

不要直接双击 HTML、使用 Live Server 或换一个端口打开前端：页面 API 由同一个 Flask 服务提供，写请求需要匹配本机地址与 Origin。

SQLite 自动创建于 `instance\gemdrop-fashion.sqlite3`。旧钻石 demo 的 `instance\gemdrop.sqlite3` 保留但不自动迁移，防止把旧商品兴趣误算到新商品；新演示的授权和计数从头开始。`.gitignore` 忽略 `instance`、`.env` 和缓存；不要提交数据库、上传照片或密钥。

### 可选大模型配置（维护者）

三处 AI 及个人照片分析共用进程环境变量 `DEEPSEEK_API_KEY`，后端使用 `deepseek-flash` 的视觉与 JSON 接口。**服务不会自动读取 `.env`。**

1. 仅在 `.env` 不存在时复制模板，再手动填写 `DEEPSEEK_API_KEY=`，不加引号、不打印或提交密钥：

```powershell
if (-not (Test-Path -LiteralPath .env)) {
    Copy-Item -LiteralPath .env.example -Destination .env
}
```

2. 填写完成后，在网页项目目录、启动服务的同一个 PowerShell 窗口加载；该脚本不会输出密钥：

```powershell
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

## 隐私与数据生命周期

- 首页授权用于浏览、喜欢、跳过和收藏的个性化推荐。改变勾选不是撤回操作，只有明确点击撤回按钮才清理当前会话的兴趣与保留预订。
- 会话使用随机 cookie 标识，HttpOnly / SameSite=Lax，期限为7天；没有登录、用户账户或真人去重。同浏览器同站点标签页共享会话，独立浏览器 / 无痕会话可拥有不同标识。
- 兴趣事件与授权状态保存在本机 SQLite，关闭网页或重启服务不会删除。cookie 到期也不代表数据库事件已自动清理；可使用明确撤回或演示计数重置。
- 照片预览只在页面内存中；开始分析后会上传至大模型。服务压缩图片并去除元数据，不主动持久化个人照片。清除照片或撤回授权会移除本地预览并停止本地等待。
- 三处 AI 分别发送样例图片与 ID、实际标签偏好、匹配条件与候选；不发送浏览器标识。大模型服务已经接收的数据不能靠本地清理自动撤回。
- 供应商只获得聚合统计，不获得客户照片、问卷或会话标识。规则偏好与照片线索不用于推断身份、人格、健康、身高或体重。
- 当前仅适合本机演示；没有生产级身份控制、自动数据到期清理或公开部署配置。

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

JSON 模式不保证业务结构或文字准确。后端和前端都校验字段、枚举、长度及商品 / 偏好依据；未知、重复、缺失商品以及超预算候选被拒绝。匹配解释按请求中的候选顺序返回，不改变规则排序。

共享数据使用 `/api/commerce/state`、`consent`、`events`、`reserve`、`dashboard` 与 `reset`。写操作要求本机同源 Origin。匿名 cookie 为 HttpOnly / SameSite=Lax；不是生产身份系统。

### 可选照片与问卷

Discover / Find 都可跳过照片，完成八个简短问题。照片上传步骤说明“会上传至大模型”，用户明确继续后才上传；仅提交有权使用的照片。首页同意仅针对浏览、喜欢和收藏的个性化推荐用途。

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

未上传的观察必须为 `null`。照片在答题时后台分析，报告展示可用线索；只有用户勾选确认后才作为排序的辅助参考，可随时取消。问卷条件优先。结果失败或等待过久可直接点击「不等待照片，仅使用问卷」。切换体验或更换数据隔离旧响应。

### 请求可靠性

- 大模型上游请求及一次空白重试共用35秒检查预算，每次 socket 等待最多20秒；DNS 等底层操作不保证严格墙钟上限。
- 前端45秒停止等待。只有空白 JSON 最多自动重试一次，其他错误手动重试。
- 响应最多32 KiB，拒绝重复 JSON 字段、非法常量、截断及无效结构。
- 失败返回 `error` 和 `code`，不转发密钥或上游错误正文。常见码：`NOT_CONFIGURED`、`INVALID_CONFIGURATION`、`INVALID_INPUT`、`RATE_LIMITED`、`ANALYSIS_TIMEOUT`、`CONNECTION_FAILED`、`INVALID_RESPONSE`。
- AI 网络调用不持有共享数据库事务锁，不阻塞其他浏览器的预订写入。取消本地等待不能撤回已发送的数据或保证远端停止处理。

## 已取消的功能

不保留库存 CSV 导入、任意商品上传、embedding 聚类、国家需求 / 销量预测、虚假倒计时、市场行情图、利润估算、付款、发货或自动营销入口，避免未验证功能影响展示。原下载模型与个人数据集不属于本 demo 的上传内容。

## 常见问题

| 现象 | 处理方式 |
| --- | --- |
| `No module named flask/PIL` | 使用启动服务的同一个 Python 执行上面的依赖安装命令，不必安装训练模型依赖 |
| 5050端口被占用 | 停止本项目原服务后重启，不要终止不相关进程或随意修改前端端口 |
| 首页一直加载或出现网络失败 | 确认 Flask 仍在运行，并访问 `http://127.0.0.1:5050/`；恢复服务后刷新网页 |
| 页面不是最新版本 | 静态文件修改后刷新页面；Python 或环境变量修改后还需重启服务 |
| AI 提示未配置 / 超时 / 无效结果 | 核对进程环境与配置，稍后手动重试；展示时可完全跳过 AI，不影响基础推荐 |
| 照片失败或等待过久 | 使用 JPG / PNG / WebP，每张不超过8 MB；可重试、清除照片，或点击「不等待照片，仅使用问卷」 |
| Find 无结果 | 调整类型或预算；范围按固定示意价格过滤，不使用隐藏的折扣价格 |
| 计数不是零 | 旧演示数据仍在 SQLite；按需点击供应商看板的「重置演示计数」，注意它影响所有会话 |
| 修改目录后商品没有变化 | 现有数据库只在首次创建时导入目录；计数重置不重新导入商品，当前 demo 不提供库存编辑 |
| 页面刷新后返回体验选择 | 模式、问卷、照片与 AI 缓存仅保留在页面内存；授权和兴趣记录保留在数据库，这是当前行为 |
| 缺少 Playwright / Chromium 或 `node` | 只有测试需要这些工具；基础启动仍只需要 Python、Flask、Pillow |
| 想让手机访问或发布网站 | GitHub 推送不是部署；当前仅监听本机，公开发布需另行补齐 HTTPS、访问控制、数据管理与素材授权核查 |

## 测试

后端测试无需启动服务：

```powershell
python -m unittest test_app test_commerce -v
node --check app.js
```

完整浏览器测试需要 Python Playwright 和 Chromium，仅缺少时安装：

```powershell
python -m pip install playwright
python -m playwright install chromium
```

在网页项目目录运行已验证的完整命令：

```powershell
node --check app.js
python -m unittest test_app test_commerce test_browser -q
```

浏览器测试自动启动随机本机端口与临时 SQLite，不占用5050、不修改展示数据。所有大模型请求使用 mock；不读取实际密钥、不上传真实照片或验证真实接口效果。

目前 **81 项通过**：21项照片接口、17项共享数据与三处 AI、43项浏览器使用测试。覆盖预算上限边界、明确条件优先、重复反馈去重、照片线索确认与取消、大模型乱序不改变推荐，以及授权、异步状态、旧分析隔离、默认隐藏预订、路由与手机布局。保留的预订回归用例仅在测试 HTML 中开启该功能。范围与限制（包括既有类型提示）见 [测试报告](TEST_REPORT.md)。
