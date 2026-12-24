# 数理千知 · Shuli Qianzhi

**一个面向大学数学自学和小组研讨的开源平台。** 从课程资料里找到一段推导，选中有疑问的句子，画图验证，再把解法留给下一位读到这里的人。

[访问网站](https://shuliqianzhi.cn/) · [免登录试画](https://shuliqianzhi.cn/workspace.html?create=1) · [图文使用指南](docs/guide.md) · [系统架构](#系统架构) · [本地运行](#本地运行) · [English](docs/README.en.md)

我最初做数理千知，是为了整理散落在文件夹、Obsidian 笔记和题库里的数学资料。复习时我常常记得一个结论，却找不到当初写下它的那一页。和同学讨论时，一张截图还得配上书名、章节和一长段解释。

因此，数理千知让**资料有出处、图形能修改、讨论能回到原文**。复习时可以从学科目录寻找讲义，也可以从一段批注或一张裁片回到当时的推导。

[![数理千知的六项学习任务、浏览器应用与服务端结构](docs/images/system.svg)](docs/architecture.md)

## 功能导览

| 想做什么 | 从哪里开始 | 设计用意 |
| --- | --- | --- |
| [整理教材和笔记](docs/guide.md#资料管理) | **资料库** → 更换学科 → 教材、笔记或章节 | 按课程归档，保留章节、来源和署名。投稿先审后发，方便小组共用一份目录。 |
| [找一个知识点](docs/guide.md#学科导航) | **学习宇宙** → 浏览星图，或检索课程、章节、资料、题目 | 初学时看学科结构，复习时凭一个关键词直达讲义和习题。 |
| [把推导画出来](docs/guide.md#绘图笔记与共建) | **魔法笔记** → 裁片素材、函数绘图、共建 | 裁片保留出处。函数、曲面和几何图形保留参数，下一位编辑者可以接着推演。 |
| [在推导中插图](docs/guide.md#在解题步骤中插图) | **题库** → 更多操作 → 提交解法 → 插入绘图 | 在文字与公式之间手绘辅助线、作函数图或构造几何图形。图文一起预览、一起送审。 |
| [请同学一起解题](docs/guide.md#研讨与悬赏) | **社区** → 问答讨论、悬赏协作、夯拉榜 | 已有题目收集不同解法，独立难题征集回答，开放话题用投票和评论交流。 |
| [给一句话写批注](docs/guide.md#阅读与批注) | **资料阅读器** → 选中文字 → 私人批注或共享讨论 | 私人思路和成员讨论分开保存。段落旁的数字气泡把回复带回原文。 |
| [检验理解并复习](docs/guide.md#练习与复盘) | **题库** → 随机练习、选题组卷、错题收藏 → **首页** | 围绕同一章节练习，回到首页继续上次的路线、复盘错题或重读资料。 |

## 用一个问题走一遍

**抛物线上两点的横向间距减半，割线斜率也会减半吗？**

下面是开源版的实际界面。三篇原创讲义和六道练习随仓库提供，截图中的讨论和悬赏由演示账号创建。

| 01　资料库 · 按学科找讲义 | 02　学习宇宙 · 同时找资料和题目 |
| --- | --- |
| [![资料档案馆按高等数学和笔记筛选割线讲义](docs/images/archive.png)](docs/images/archive.png) | [![三维课程星图和割线的两条检索结果](docs/images/search.png)](docs/images/search.png) |
| 选「高等数学 → 笔记」，打开《割线如何变成切线》。 | 搜索 **割线**，分别打开资料和题目，对照概念与练习。 |
| **03　魔法笔记 · 让图形跟着参数变化** | **04　社区 · 邀请同伴补充一种解释** |
| [![抛物线及可编辑的切线和割线](docs/images/calculus.png)](docs/images/calculus.png) | [![悬赏列表展示课程、求解要求、采纳状态和解答数](docs/images/bounty.png)](docs/images/bounty.png) |
| 在[绘图工作台](https://shuliqianzhi.cn/workspace.html?create=1)点「函数绘图」，输入 `x^2`，固定横坐标 1，把另一点从 2 拖到 1.5。 | 在「悬赏协作」写清已知条件和卡住的步骤。展开解答，采纳能解释原因的一条。 |
| **05　阅读器 · 追问原文中的一句话** | **06　题库 · 独立算一次** |
| [![讲义侧边栏引用选中的问题，成员补充从左侧逼近的思路](docs/images/annotation.png)](docs/images/annotation.png) | [![提交割线斜率的计算结果并核对公式解析](docs/images/practice.png)](docs/images/practice.png) |
| 选中那句猜想，记录自己的判断。想追问时，另写一条共享讨论。 | 提交后对照解析。换到左侧再试一次，斜率会从哪个方向靠近 2？ |

若两点横坐标分别是 $1$ 和 $1+h$，那么当 $h \ne 0$ 时，割线斜率为

$$
k=\frac{(1+h)^2-1}{h}=2+h
$$

当 $h$ 从 1 变成 0.5，斜率从 3 变成 2.5。**减半的是割线斜率与切线斜率 2 的差。** [跟着图文指南复现这次实验 →](docs/guide.md#绘图笔记与共建)

## 可以接着编辑的数学图形

| [自由作图](https://shuliqianzhi.cn/workspace.html?create=1&tool=geometry) | [三元隐式曲面](https://shuliqianzhi.cn/workspace.html?create=1&tool=implicit) |
| --- | --- |
| [![两圆确定的交点与菱形](docs/images/construction.png)](docs/guide.md#用两个圆构造菱形) | [![圆环面与橙色截线](docs/images/implicit.png)](docs/guide.md#隐式曲面与截线) |
| 载入「双圆示例」，拖动圆心 A。观察交点、菱形与垂直平分线如何一起移动。 | 选择「圆环面」，移动截面，观察两条截线如何合为一条。 |
| **截开一个马鞍面** | **让三角形的三个中心相遇** |
| [![拖动平面观察马鞍面的截线](docs/images/surface.png)](docs/guide.md#截开一个马鞍面) | [![等比例坐标系中的中线、高和外接圆](docs/images/geometry.png)](docs/guide.md#让三角形的三个中心相遇) |
| 输入 `z = x^2 - y^2`，把截面从 x = 0 移到 x = 1。橙色抛物线的顶点升高了多少？ | 拖动顶点 C，观察重心、垂心和外心。试着让它们重合，再看三条边的长度有什么关系。 |

还可以[用极坐标画玫瑰线](https://shuliqianzhi.cn/workspace.html?create=1&tool=polar)。插入后，**Ctrl + 右键**或双击图形即可继续编辑。触屏上选中图形，点「编辑图形」。[操作与备份指南](docs/guide.md#用两个圆构造菱形)

## 系统架构

[查看系统结构全图](docs/images/system.svg) · [资料流转与协作时序](docs/architecture.md)

浏览器端使用 **JavaScript 和 Vite** 组织多页应用。课程星图采用 **Three.js**，阅读器使用 **MathJax**，画板通过 **React** 嵌入 **Excalidraw**。完整服务使用 **Node.js** 处理请求，按业务分别保存到 JSON 文件和 SQLite。共建通过 **SSE** 通知成员有新版本。

| 工程问题 | 处理方式 | 阅读代码 |
| --- | --- | --- |
| 资料库和星图如何指向同一篇笔记？ | 以资料 ID 关联课程、章节和阅读入口。检索结果按内容类型分流。 | [资料目录](src/materials/catalog.mjs) · [学科检索](learning-cosmos.js) |
| 公式排版后，如何定位原来的选句？ | 将公式作为一个单元计数，结合资料版本、段落指纹和选区偏移定位。遇到歧义时保留原引用。 | [选区](src/reader/text-selection.mjs) · [原文定位](src/reader/reading-location.mjs) |
| 为什么插入的图形还能修改？ | 图形同时保存表达式、坐标范围和构造参数。重开时从参数重建图形。 | [图形数据](src/workbench/math-assets.mjs) · [切线和割线](src/workbench/constructions.mjs) · [曲面与几何](src/workbench/spatial-math.mjs) |
| 两个人同时保存怎么办？ | 服务端检查权限和基础版本。过期写入返回冲突，客户端留存恢复稿。 | [客户端](src/workbench/shared-projects.mjs) · [服务端](backend/lib/workbench-projects.js) |

**当前范围**　支持直角坐标、极坐标、显式与隐式曲面及关联几何构造。曲面采用数值采样，范围和精度会影响细节。共建按画板版本同步，尚不支持多人逐笔合并。

## 本地运行

在线工作台可免登录试画。正式站的课程和社区入口使用邀请注册。想完整体验示例，可在本机运行，准备 **Git、Node.js 24 和 npm** 即可。

```sh
git clone https://github.com/Zzlian1225/shuli-qianzhi.git
cd shuli-qianzhi
npm ci
npm run dev
```

打开 [本地资料库](http://127.0.0.1:5173/#materials)、[学习宇宙](http://127.0.0.1:5173/#map) 或 [《割线如何变成切线》](http://127.0.0.1:5173/material-reader.html?id=postgrad-secant)。也可直接进入[三维曲面](http://127.0.0.1:5173/workspace.html?create=1&tool=surface)或[平面几何](http://127.0.0.1:5173/workspace.html?create=1&tool=geometry)。默认使用本地演示身份，无需邀请码、数据库服务或 AI 密钥。跨账号讨论、审核和共建请使用下方全栈模式。

### 体验邀请注册与共建

```sh
npm run dev:full
```

打开 [本地登录页](http://127.0.0.1:5174/#login)，用终端显示的临时站长账号登录。点击右上角账号，在「注册邀请码」中获取今日码，复制邀请链接。多个同伴可以用同一链接和各自的邮箱注册，链接在北京时间次日零点失效。用另一个浏览器或隐私窗口打开链接即可体验。回到站长画板，在「共建」中创建工程并邀请新账号，然后在对方的「共建」面板接受邀请。编辑完成后点「同步修改」提交新版本。

本地全栈服务只监听 `127.0.0.1`，数据写入用户主目录下的 `.shuli-qianzhi-demo/`。重启后站长密码和会话密钥会更新，已有数据会保留。演示请使用虚构邮箱。开发服务仅供本机使用，[公开部署前请阅读安全说明](SECURITY.md)。

### 验证

```sh
npm test
npx playwright install chromium
npm run test:e2e
npm run build
```

[浏览器用例](tests/example.spec.js)会打开讲义、构造切线和割线、核对斜率、插入画板、提交练习并检索同一知识点。构建命令使用当前 Git 提交生成对应源码包，请从独立克隆的仓库运行。

## 参与和许可

欢迎体验，也欢迎带着你在学习中遇到的具体问题来[提 Issue](https://github.com/Zzlian1225/shuli-qianzhi/issues)。如果这套工具对你有用，欢迎点一个 **Star**，方便以后找回来。想参与开发，可以从[补充一个原创教学样例](CONTRIBUTING.md)开始。

本站的阅读定位、图形构造、资料与练习联动、画板版本同步由项目实现。工作台采用 [Excalidraw](https://github.com/excalidraw/excalidraw)，旧版纸页笔记基于 [PenEcho 0.6.0](https://github.com/penecho/penecho) 修改。开源版保留应用前后端和独立样例，不包含正式站的课程原文、真实题库、成员记录或部署配置。

代码按 [AGPL-3.0-only](LICENSE) 发布。上游声明、字体许可与品牌说明见 [NOTICE](NOTICE)、[字体许可证](assets/fonts/licenses/) 和 [TRADEMARKS.md](TRADEMARKS.md)。
