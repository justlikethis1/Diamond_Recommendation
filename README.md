# GEMDROP · Discover / Find

一个可本机完整运行的钻石首饰 demo：主题探索、直接匹配、免费演示预订、邀请朋友共同预订同款，以及供应商 / 客户双看板。

三处可选 AI：

- **B2B**：样例商品图片视觉标签。
- **Discover**：根据实际喜欢、收藏、跳过整理多元偏好摘要。
- **Find**：对已按类型和预算严格筛选的候选排序并解释。

无需大模型密钥也可走通本地展示。AI 接口失败明确提示，不用规则结果伪装成功。商品与价格档位均为样例，不付款、不发货，不做砍价或返佣。

## 启动

```powershell
Set-Location diamond-studio
python -m pip install Flask Pillow
python app.py
```

打开 [http://127.0.0.1:5050/](http://127.0.0.1:5050/)。

完整配置、三分钟演示步骤、邀请范围和接口结构见 [使用说明](diamond-studio/README.md)。

## 验证

当前 **52 项测试通过**，覆盖三处 AI 结构校验、邀请同款、双浏览器同步、价格回算、路由及手机布局。

[测试报告](diamond-studio/TEST_REPORT.md) · [环境变量模板](diamond-studio/.env.example)

测试不调用真实大模型；真实服务的延迟与准确率未验证。此仓库是代码交付，不是公开网站部署，本机邀请链接不能直接用于朋友的手机。

不包含原下载模型、个人数据集、真实照片、密钥或本地 SQLite 数据库。
