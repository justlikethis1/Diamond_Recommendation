# ÉCLAT · 钻石首饰推荐原型

一个本机运行的网页原型：通过问卷和可选照片，生成趣味风格画像，并从示意商品库中推荐钻石首饰。

## 功能

- **分步体验**：隐私确认后选择女性或男性视角；女性路线提供滑动问答和叠卡推荐，男性路线将推荐与行情终端放在一起。
- **问卷画像**：根据珠宝偏好、生活方式和穿搭回答，生成趣味画像。可选择“不确定”，结果不是 MBTI 或心理测评。
- **可选照片分析**：手部、面部和全身照片均可选。DeepSeek 分析与问卷填写并行；完成问卷后可先阅读画像，照片结果未返回时查看推荐会等待，失败可重试。
- **匹配与行情**：先按选择的首饰类型和预算过滤，再根据问卷与照片线索排序。行情页面展示指定规格裸钻的历史价格快照。

## 本机启动

需要 Python、Flask 和 Pillow。Windows PowerShell 中执行：

```powershell
cd F:\Diamond_Recommendation\diamond-studio
python -m pip install Flask Pillow
```

### 配置 DeepSeek（可选）

跳过照片时，问卷和推荐可直接使用，无需密钥。如需分析照片：

1. 从 [DeepSeek 开放平台](https://platform.deepseek.com/) 获取 API 密钥。视觉调用可能收费。
2. 复制模板：

   ```powershell
   Copy-Item .env.example .env
   ```

3. 打开 `.env`，在 `DEEPSEEK_API_KEY=` 后填写密钥，**不加引号**、不留空格；不要将密钥发给他人或提交到版本库。`.gitignore` 已忽略 `.env`，但仍应检查提交内容。
4. 服务只读取进程环境变量，**不会自动加载 `.env`**。在启动服务的同一个 PowerShell 窗口中执行以下命令，从模板格式的文件读取密钥（不要打印变量）：

   ```powershell
   & {
       $entries = @(Get-Content -LiteralPath .env | Where-Object { $_ -match '^DEEPSEEK_API_KEY=' })
       if ($entries.Count -ne 1) { throw '.env 中必须且只能有一行 DEEPSEEK_API_KEY=' }
       $key = $entries[0].Substring('DEEPSEEK_API_KEY='.Length).Trim()
       if ([string]::IsNullOrWhiteSpace($key)) { throw '请先在 .env 中填写 DeepSeek API 密钥' }
       $env:DEEPSEEK_API_KEY = $key
   }
   ```

   也可直接在当前进程环境中设置 `DEEPSEEK_API_KEY`，无需创建 `.env`。修改密钥后须重新执行加载命令并重启服务。

### 启动

```powershell
python app.py
```

浏览器打开 [http://127.0.0.1:5050/](http://127.0.0.1:5050/)。如果 5050 端口已被占用，请先停止已有的本项目服务。停止服务可在运行窗口按 `Ctrl+C`。这是仅监听本机的开发原型，不适合直接公开部署。

## 照片与隐私

用户在首页确认隐私说明后，选照片并点击下一步时，照片会经本机服务处理后发送给 DeepSeek。每张图片不超过 8 MB、总上传不超过 25 MB；服务会去除元数据、缩放并转换为 JPEG，不主动保存照片，但处理时可能产生临时文件。

同一组照片的成功分析只缓存在当前页面内存中；更换或清除照片、撤回同意或刷新会清除缓存。取消等待不能撤回已经发送给 DeepSeek 的照片。第三方处理与保留方式请参阅 [DeepSeek 开放平台隐私政策](https://cdn.deepseek.com/policies/zh-CN/deepseek-open-platform-privacy-policy.html)；正式部署前需确认照片使用权限及隐私合规。

照片结果受光线、角度和遮挡影响，仅用于搭配灵感；不能可靠测量实际身高、体重、指围或确定冷暖肤色，也不用于判断人格。

## 结构化分析与推荐

后端调用 [DeepSeek 视觉 API](https://api-docs.deepseek.com/guides/vision/) 的 `deepseek-flash`，成功响应格式固定：

```json
{
  "schema_version": 1,
  "observations": { "hand": "手部观察", "face": null, "body": null },
  "style": "unknown",
  "design_scale": "delicate",
  "ring_shape": "elongated",
  "suggestion": "可尝试轻巧的纵向轮廓"
}
```

- 未上传照片的观察为 `null`。`style` 为 `minimal`、`romantic`、`bold` 或 `unknown`，与问卷风格编码一致，只依据面部或全身照片中可见的服饰、配饰判断。
- `design_scale` 为 `delicate`、`balanced`、`statement` 或 `unknown`；`ring_shape` 为 `round`、`elongated`、`geometric` 或 `unknown`，未上传手部照片时必须为 `unknown`。线索不足时使用 `unknown`。
- 画像展示照片与问卷风格线索的一致、不同或不足；风格匹配中问卷权重高于照片，其他线索仍参与排序。
- JSON 模式不保证业务字段，服务端校验结构、枚举、长度和照片关联；无效结果报错，不进入推荐。空白响应最多自动重试一次，其他失败需用户手动重试。真实 API 的延迟和准确率尚未验证。

## 原型边界

- 商品、价格和本地 AI 生成的钻石首饰图片均为示意，不是实物商品、材质鉴定或真实报价。
- 行情是 [The Diamond Price](https://thediamondprice.com/blog/article/diamond-price-index-2026/) 的 2026 年 7–12 月美国零售挂牌价格快照，采集于 2026-12-09，不自动更新；12 月数据尚未完整。它仅针对 1 克拉圆形天然裸钻，不能代表成品价格或证明最佳购买时机。
- 报价参考分是与该快照的演示比较，不是公允估值；下跌提醒仅检查已记录的快照，不会实时监测或发送通知。

## 验证

在项目目录运行：

```powershell
python -m unittest test_app -v
node --check app.js
```

第二条需要安装 Node.js。测试使用模拟 API 响应，不会验证真实 DeepSeek 服务。
