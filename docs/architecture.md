# 系统架构与设计取舍

[项目首页](../README.md) · [按界面操作](guide.md) · [本地运行](../README.md#本地运行)

![浏览器模块、本地存储与 Node.js 服务之间的数据边界](images/system.svg)

### 怎样读这张图

顶部是用户能完成的任务。首页汇总最近资料、路线与待复盘项目，阅读器从资料进入。中间是浏览器负责的检索、排版和编辑。底部有两条保存路径，本机画板和阅读草稿保存在浏览器，跨成员的操作要经过服务端。

| 层次 | 主要职责 | 实现入口 |
| --- | --- | --- |
| 页面与导航 | 首页、资料库、星图、题库、社区按路由切换。阅读器、投稿页和画板有独立入口。 | [路由](../navigation.js) · [页面组装](../app.js) · [构建配置](../vite.config.mjs) |
| 资料与学科 | 聚合课程和资料信息，按章节筛选，为检索结果保留类型及标识。 | [档案馆](../materials-harbor.js) · [资料目录](../src/materials/catalog.mjs) · [检索](../learning-cosmos.js) |
| 阅读与笔记 | 排版数学公式、映射选区、保存出处、在画板中重建函数、曲面和几何图形。 | [阅读器](../src/reader/) · [工作台](../src/workbench/) |
| 练习与研讨 | 管理作答、解法审核、悬赏采纳、话题投票和评论。 | [题库与解法](../app.js) · [悬赏](../bounty.js) · [话题](../community-reviews.js) |
| 服务与持久化 | 校验账号与资源权限，存储阅读记录、讨论和工程版本，向工程成员发送新版本通知。 | [Node.js 应用](../backend/lib/app.js) · [文件存储](../backend/lib/json-store.js) · [共建服务](../backend/lib/workbench-projects.js) |

## 01　资料如何进入学习路径

`npm run dev` 直接加载仓库中的示例。全栈模式下，成员还可以提交新资料。内置资料和成员投稿的来源不同，访问某条投稿时仍需由服务端判断当前账号能否读取。

```mermaid
flowchart TD
    Built["仓库内置讲义"] --> Library["资料库 · 课程与章节"]
    Submit["单篇 Markdown 投稿"] --> Review["待审稿"]
    Batch["站长批量导入章节"] --> Review
    Review -->|审核通过| Library
    Library -->|资料 ID| Reader["阅读器"]
    Library -->|可见资料的标题、摘要、标签| Index["学习宇宙检索"]
    Bank["题库"] -->|题干与标签| Index
    Index -->|资料结果| Reader
    Index -->|题目结果| Practice["题目与解析"]
    Reader -->|圈取推导| Board["裁片素材与画板"]
    Reader -->|选中文字| Notes["私人批注或段落讨论"]
    Practice -->|提交解法并通过审核| QA["社区问答"]
```

**为什么保留两个检索入口？** [档案馆](../materials-harbor.js)回答“这门课有哪些讲义”，分类与筛选决定当前列表。[学习宇宙](../learning-cosmos.js)回答“这个词在哪些课、章节、讲义或题目里出现”，把结构化字段组织成带类型的结果。检索「割线」时，[讲义](../postgraduate-math-materials.json)和[题目](../questions.json)可以同屏出现，点击后各自打开原页面。这里依赖标题、摘要、标签和题目等字段，不保证匹配讲义正文中的每一个词。

**如何避免批量导入直接发布？** [投稿页](../material-submit.js)先把文件整理成可修改的章节队列，站长保存待审稿后再决定是否公开。提交和审核使用不同操作。示例见[目录检索测试](../scripts/learning-cosmos-search.test.js)和[服务端测试](../backend/test/api.test.js)。

## 02　批注、讨论与解法为什么分开

| 记录 | 定位依据 | 可见性与操作 |
| --- | --- | --- |
| 私人批注 | 资料、段落、可选的词句范围 | 本人编辑和重读。保留本机草稿，启用账号服务时同步个人记录。 |
| 共享讨论 | 资料版本、段落、引用的文字 | 需要单独发布。有权访问该资料的成员可阅读和回复，气泡显示该段的讨论数量。 |
| 题目解法 | 题目 ID | 提交后待审，通过后在「问答讨论」展示。 |
| 悬赏与解答 | 独立问题及其解答 ID | 按问题状态筛选，提问者或站长可以采纳解答。 |
| 夯拉榜话题 | 话题 ID | 成员投票、评论，按热度、最新或争议排序。 |

[讲义解析](../src/reader/document-model.mjs)先区分标题、正文和公式等内容块。[选区映射](../src/reader/text-selection.mjs)把行内公式当作一个整体，跳过辅助朗读节点，以免 MathJax 排版后同一段文字被重复计数。

[原文定位](../src/reader/reading-location.mjs)同时记录版本、段落标识、文本指纹和偏移。版本一致时匹配原段落。资料修订后，原版与新版中的匹配都必须唯一，才可以重新定位。有多个候选时返回歧义状态，避免把笔记挂到另一处相同的句子上。可用[定位测试](../scripts/reading-location.test.mjs)和[段落讨论测试](../backend/test/reader-discussions.test.js)检查这些边界。

## 03　裁片和数学图形保存了什么

| 放入画板的内容 | 保留的数据 | 重新打开后 |
| --- | --- | --- |
| [阅读裁片](../src/workbench/clips.mjs) | 图像、素材标识、来源资料和位置 | 保留原始排版，可以从素材列表回到出处。 |
| [函数图](../src/workbench/math-assets.mjs) | 表达式、坐标范围、曲线标识、切点和割线参数 | 选中图形，重新打开编辑器，改变参数再更新。 |
| [三维曲面](../src/workbench/spatial-math.mjs) | 表达式、采样范围、旋转角、缩放和截面 | 可移动截面，重新采样并调整视角。 |
| [极坐标](../src/workbench/polar.mjs) | 半径函数、起止角和视野 | 按弧度重新计算曲线，保留负半径。 |
| [自由几何](../src/workbench/geometry.mjs) | 对象标识、依赖顺序、点坐标和显示设置 | 共享点改变时依次计算中点、交点和图形。 |
| [三角形研究](../src/workbench/spatial-editor.mjs) | 顶点、辅助构造开关、视野中心和半径 | 拖动任一顶点重新计算中线、高、外接圆和读数。 |
| [私人画板](../src/workbench/storage.mjs) | 场景、文件和所属账号信息 | 在当前浏览器的 IndexedDB 恢复，也可导出后导入。 |

[表达式解析器](../src/magic-notebook/tools/function-sampler.mjs)把输入转成可以采样的函数。[构造模块](../src/workbench/constructions.mjs)用有限差分估计切线斜率，遇到非有限值或不稳定的估计会提示调整点位。割线两端横坐标相同时无法计算差商。数值图形用于探索，导数是否存在仍要根据定义判断。

**曲面和几何图怎样进入画板？** [渲染器](../src/workbench/spatial-canvas.mjs)把曲面、极坐标曲线或几何构造绘制成 1440 × 900 的 PNG。显式曲面使用 48 × 48 网格。[隐式曲面](../src/workbench/implicit.mjs)使用 34 × 34 × 34 体素提取过零曲面，并在截面上独立计算等值线。图像负责显示，Excalidraw 元素的 `customData.shuli.source` 保存带版本的参数。导入后校验字段，再从参数重建编辑器。只复制 PNG 会丢失编辑能力，跨设备请使用完整的 `.excalidraw` 文件。

[图形定位](../src/workbench/math-selection.mjs)将指针位置换算到画板坐标，按图层顺序命中图形。二维图的副本结合当前分组和源标识定位，避免更新原件。[对应测试](../tests/workbench-construction.spec.js)覆盖快捷重开、组合绘制和文件导入。

**重开时如何避免覆盖？** 编辑器记录原元素的标识、版本和附件标识。确认更新时再次比较，若远端已经修改原图，允许将当前草稿另存为新图。画板在内存中保留撤销所需的附件，[序列化](../src/workbench/scene.mjs)时过滤已失去引用的曲面和几何快照。

[数值测试](../scripts/workbench-spatial.test.mjs)覆盖截线、退化三角形和采样异常。[绘图交互测试](../tests/workbench-spatial.spec.js)验证触控、快捷键、导出重开和小屏布局。

[工作台浏览器测试](../tests/workbench.spec.js)检查鼠标拖动、撤销、裁片来源、画板归属和函数图重开。

## 04　两个人同时编辑第 7 版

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

[服务端](../backend/lib/workbench-projects.js)校验成员、角色和基础版本。SSE 新版本通知只含工程标识和版本号。[客户端](../src/workbench/shared-projects.mjs)遇到冲突会保护尚未同步的修改。这样可以避免旧稿直接覆盖新稿，代价是两人同时修改的笔画需要自行整合。参考[双账号冲突与撤权测试](../tests/workbench-shared-api.spec.js)。

## 05　运行与存储边界

| 数据 | 存储位置 | 生命周期 |
| --- | --- | --- |
| 示例讲义与题目 | 仓库中的静态 JSON | 跟随构建发布，适合可公开的样例。 |
| 阅读位置、批注草稿 | 浏览器 localStorage | 留在当前浏览器，清除站点数据可能丢失。 |
| 私人画板、裁片 | 浏览器 IndexedDB | 按本机身份读取，跨设备使用前应导出画板。 |
| 账号、站点邀请、投稿、作答进度、解法、悬赏和话题 | Node.js 服务的 JSON 文件 | 全栈模式使用本地数据目录。 |
| 个人阅读记录、段落讨论、工程成员与画板版本 | 服务端 SQLite | 对应接口校验身份及资源范围。 |

[本地启动器](../scripts/full-stack.mjs)让页面与 API 在同一个回环地址下运行。两种模式使用不同端口，本地演示身份没有完整服务的权限。[注册流程](../backend/lib/registration-invitations.js)在密码处理完成后再次核验邀请码，将账号和用码记录一起写入。当前依赖单进程串行写入，扩展到多进程前需要共享事务存储。邮箱只做格式和重复校验。

**部署注意事项。** 构建产物和对应的 Git 源码包均应视为可公开。私有教材、成员上传和运行数据应放在静态目录之外，并在服务端逐次校验读取权限。请先阅读[安全说明](../SECURITY.md)。

[返回使用指南](guide.md) · [运行与测试](../README.md#本地运行) · [参与贡献](../CONTRIBUTING.md)
