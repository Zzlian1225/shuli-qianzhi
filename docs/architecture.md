# 数理千知的架构与取舍

[返回项目首页](../README.md) · [打开画板](https://shuliqianzhi.cn/workspace.html?create=1)

## 一道题如何在系统里流转

读讲义时，学生关心的是「证明里这一步为什么成立」。到了画布上，同一个问题变成「把点换个位置还成立吗」。系统为两件事保留不同的数据。裁片保存出处，函数图保存构造方法。

```mermaid
flowchart TB
    subgraph Client["浏览器 · Vite 多页应用"]
        Search["学习宇宙 · Three.js"] -->|资料 ID| Read["讲义 · MathJax"]
        Search -->|题目 ID| Quiz["题库 · 练习与复盘"]
        Read -->|裁片和原文位置| Board["画板 · React + Excalidraw"]
        Plot["表达式与点坐标"] -->|采样和数值求导| Board
        Read -->|阅读位置和批注| Local["localStorage / IndexedDB"]
        Board -->|私人画板和恢复稿| Local
        Quiz --> Local
    end
    subgraph Server["启用完整服务时 · Node.js"]
        HTTP["同源 HTTP API"]
        HTTP -->|账号、邀请、进度| JSON["JSON 文件"]
        HTTP -->|阅读、讨论、画板| SQL["SQLite · WAL"]
    end
    Read <-->|个人记录和讨论| HTTP
    Board -->|带版本号的画板快照| HTTP
    HTTP -->|SSE 版本通知| Board
    Quiz <-->|题目和进度| HTTP
```

## 01 · 关闭笔记后，图还可以再编辑

[表达式解析器](../src/magic-notebook/tools/function-sampler.mjs)把输入转成可采样的表达式。以 `x^2` 为例，函数图的源数据包含表达式、横纵坐标范围和一组构造参数。每条辅助线都指向具体函数，便于在同一坐标系比较多条曲线。

[构造模块](../src/workbench/constructions.mjs)比较左右差商和中心差分，在估计不稳定或结果非有限时提示用户调整点位。割线两端横坐标相同会拒绝构造。数值估计适合探索图形，严格证明仍需依据导数定义。

[绘图模块](../src/workbench/math-assets.mjs)把这些参数和图形元素一起保存到画板中。在画板上移动图形后仍可修改参数，导出再导入也能取回源表达式。对应的[浏览器测试](../tests/workbench.spec.js)覆盖拖动、撤销、导出和重开。

## 02 · 把摘录带回原文

[讲义解析](../src/reader/document-model.mjs)将文本切成语义块。[选区映射](../src/reader/text-selection.mjs)把 MathJax 公式视为单一单位，跳过辅助朗读层，避免同一个公式被重复计数。

[原文定位](../src/reader/reading-location.mjs)优先核对版本和块标识。资料修订后，只有唯一匹配的段落可以自动重定位。相同段落出现多次时返回歧义状态。画板上的[阅读裁片](../src/workbench/clips.mjs)同时保留图像与来源信息。

## 03 · 两个人同时编辑第 7 版

```mermaid
sequenceDiagram
    participant A as 成员甲
    participant S as 工程服务
    participant B as 成员乙
    A->>S: 提交画板，基础版本 7
    S-->>A: 保存成功，版本 8
    S-->>B: SSE 通知，已发布版本 8
    B->>S: 提交仍基于版本 7 的本机稿
    S-->>B: 409 冲突，返回当前工程
    Note over B: 保留本机稿，用户决定如何处理
```

[服务端](../backend/lib/workbench-projects.js)检查成员身份、角色和基础版本。接收者收到的事件只有工程标识和版本号。[客户端](../src/workbench/shared-projects.mjs)遇到未同步修改时保护本机稿。该模型适合分阶段共建，代价是无法逐笔合并两个并行修改。可在[双账号测试](../tests/workbench-shared-api.spec.js)中复现冲突和撤权。

## 04 · 服务边界

[本地启动器](../scripts/full-stack.mjs)将浏览器和 API 放在同一个回环地址，避免开发时把服务暴露给局域网。默认预览和完整服务使用不同端口，演示身份不会获得后端权限。

[注册流程](../backend/lib/registration-invitations.js)只在生成时返回完整邀请码，持久化保存摘要、尾号与状态信息。用户和用码标识一次写入账号文件。该实现依赖单进程串行写入，扩展到多进程前需迁移到共享事务存储。邮箱目前只做格式与重复校验。

[使用边界与反馈](../SECURITY.md) · [运行与贡献](../CONTRIBUTING.md)
