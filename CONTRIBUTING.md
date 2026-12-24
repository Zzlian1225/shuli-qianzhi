# 参与数理千知

欢迎提交可以复现的体验反馈、原创小样例或修复。不需要正式站账号。

## 从一个数学问题开始

1. 参考 [讲义样例](postgraduate-math-materials.json)，写一段自己的推导。选择稳定且唯一的 `id`，填写课程、章节、摘要和 `contentMarkdown`。
2. 在 [questions.json](questions.json) 添加同一章节的一道练习。单选题的 `answer` 从 0 开始，解析请解释理由。
3. 运行 `npm run dev`，在「学习宇宙」中搜索共同关键词，检查能否打开讲义和习题，并切换深浅主题查看公式。
4. 提交前运行 `npm test`，涉及界面时再运行 `npx playwright install chromium` 和 `npm run test:e2e`。可参考[端到端样例](tests/example.spec.js)。

## 提交建议

一个 Pull Request 解决一个问题。说明复现步骤、实际结果、改动和验证方式。使用虚构用户与自行创作或明确允许再分发的素材，勿提交考试原卷、教材扫描件、个人笔记目录、账号数据或服务配置。

涉及隐私或安全问题，请先看[安全说明](SECURITY.md)。
