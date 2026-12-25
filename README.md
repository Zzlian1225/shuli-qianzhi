![数理千知 · 面向高校学生的数学学习与知识协作平台](docs/images/shuli.svg)

[访问网站](https://shuliqianzhi.cn/) · [免登录试画](https://shuliqianzhi.cn/workspace.html?create=1) · [图文使用指南](docs/guide.md) · [系统架构](#系统架构) · [本地运行](#本地运行) · [问题反馈](https://github.com/Zzlian1225/shuli-qianzhi/issues/new) · [参与共建](#参与和许可) · [English](docs/README.en.md)

同学们可以按课程查找讲义与习题，在原文旁提问，一起编辑数学图形、验证推导，并将解法留给后续学习者。

`JavaScript`　`Node.js`　`Excalidraw`　`PDF.js`　`Docker`

[![开源版资料库，在高等数学课程中搜索“割线”，找到《割线如何变成切线》](docs/images/archive.png)](docs/images/archive.png)

*从这份讲义出发，可以[跟着示例完成一次推演](#用一个问题走一遍)。正式站的课程和社区使用邀请注册，开源示例可在本机直接体验。*

## 项目背景

数理千知源于同学之间分享课程资料和交流解题思路的需要。讲义、笔记与讨论往往分散在不同地方，一张截图难以还原推导的上下文，一次有价值的讨论也很难被后来学习同一章节的同学找到。

平台以课程和章节组织资料。个人批注默认保留在自己的阅读记录里，愿意分享的勘误、解法和图形可以发布在相应位置，供同学讨论、验证和补充。

## 功能导览

| 想做什么 | 从哪里开始 | 设计用意 |
| --- | --- | --- |
| [整理教材和笔记](docs/guide.md#资料管理) | **资料库** → 更换学科 → 教材、笔记或章节 | 按课程归档，保留章节、来源和署名。投稿先审后发，方便小组共用一份目录。 |
| [找一个知识点](docs/guide.md#学科导航) | **学习宇宙** → 星系目录 → 选择课程、章节，或按关键词检索 | 星图标注各章题量。试试从「自动控制原理」进入「系统建模」，练习水箱传递函数。 |
| [把推导画出来](docs/guide.md#绘图笔记与共建) | **魔法笔记** → 裁片素材、函数绘图、共建 | 裁片保留出处。函数、曲面和几何图形保留参数，下一位编辑者可以接着推演。 |
| [在推导中插图](docs/guide.md#在解题步骤中插图) | **题库** → 更多操作 → 提交解法 → 插入绘图 | 在文字与公式之间手绘辅助线、作函数图或构造几何图形。图文一起预览、一起送审。 |
| [请同学一起解题](docs/guide.md#研讨与悬赏) | **社区** → 问答讨论、悬赏协作、夯拉榜 | 已有题目收集不同解法，独立难题征集回答，开放话题用投票和评论交流。 |
| [给一句话写批注](docs/guide.md#阅读与批注) | **资料阅读器** → 选中文字 → 私人批注或共享讨论 | 私人思路和成员讨论分开保存。段落旁的数字气泡把回复带回原文。 |
| [检验理解并复习](docs/guide.md#练习与复盘) | **题库** → 随机练习、选题组卷、错题收藏 → **首页** | 围绕同一章节练习，回到首页继续上次的路线、复盘错题或重读资料。 |

## 用一个问题走一遍

**抛物线上两点的横向间距减半，割线斜率也会减半吗？**

下面是开源版的实际界面。三篇原创讲义和六道练习随仓库提供，截图中的讨论和悬赏由演示账号创建。

| 01　阅读讲义 · 从一个猜想开始 | 02　学习宇宙 · 同时找资料和题目 |
| --- | --- |
| [![示例讲义中从割线斜率到切线方程的推导](docs/images/reading.png)](docs/images/reading.png) | [![三维课程星图和割线的两条检索结果](docs/images/search.png)](docs/images/search.png) |
| 选「高等数学 → 笔记」，打开《割线如何变成切线》。 | 搜索 **割线**，分别打开资料和题目，对照概念与练习。 |
| **03　魔法笔记 · 让图形跟着参数变化** | **04　社区 · 邀请同伴补充一种解释** |
| [![抛物线及可编辑的切线和割线](docs/images/calculus.png)](docs/images/calculus.png) | [![按需求分区和课程检索悬赏，查看求解状态和解答数](docs/images/bounty.png)](docs/images/bounty.png) |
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

试试[点选两圆之间的积分区域](https://shuliqianzhi.cn/workspace.html?create=1&tool=region)，再在画板上[单独插入 LaTeX 公式](https://shuliqianzhi.cn/workspace.html?create=1&tool=formula)。双击可修改公式和图形，按 Alt 拖动已插入的三维图可调整观察方向。[查看选区和定积分示例](docs/guide.md#选择积分区域)。

| [自由作图](https://shuliqianzhi.cn/workspace.html?create=1&tool=geometry) | [三元隐式曲面](https://shuliqianzhi.cn/workspace.html?create=1&tool=implicit) |
| --- | --- |
| [![两圆确定的交点与菱形](docs/images/construction.png)](docs/guide.md#用两个圆构造菱形) | [![圆环面与橙色截线](docs/images/implicit.png)](docs/guide.md#隐式曲面与截线) |
| 载入「双圆示例」，拖动圆心 A。观察交点、菱形与垂直平分线如何一起移动。 | 选择「圆环面」，移动截面，观察两条截线如何合为一条。 |
| **截开一个马鞍面** | **让三角形的三个中心相遇** |
| [![拖动平面观察马鞍面的截线](docs/images/surface.png)](docs/guide.md#截开一个马鞍面) | [![等比例坐标系中的中线、高和外接圆](docs/images/geometry.png)](docs/guide.md#让三角形的三个中心相遇) |
| 输入 `z = x^2 - y^2`，把截面从 x = 0 移到 x = 1。橙色抛物线的顶点升高了多少？ | 拖动顶点 C，观察重心、垂心和外心。试着让它们重合，再看三条边的长度有什么关系。 |

试试[斜面与抛物面](https://shuliqianzhi.cn/workspace.html?create=1&tool=surface&lesson=bowl)和[球柱公共体](https://shuliqianzhi.cn/workspace.html?create=1&tool=surface&lesson=pair)。拖动截面，对比立体、截面与交线的[三向正投影](docs/guide.md#截面与三向投影)。

还可以[用极坐标画玫瑰线](https://shuliqianzhi.cn/workspace.html?create=1&tool=polar)。插入后，**Ctrl + 右键**或双击图形即可继续编辑。触屏上选中图形，点「编辑图形」。[操作与备份指南](docs/guide.md#用两个圆构造菱形)

## 系统架构

[![数理千知的六项学习任务、浏览器应用与服务端结构](docs/images/system.svg)](docs/architecture.md)

[查看系统结构全图](docs/images/system.svg) · [资料流转与协作时序](docs/architecture.md)

浏览器端使用 **JavaScript 和 Vite** 组织多页应用。课程星图采用 **Three.js**，阅读器使用 **MathJax**，画板通过 **React** 嵌入 **Excalidraw**。完整服务使用 **Node.js** 处理请求，按业务分别保存到 JSON 文件和 SQLite。共建通过 **SSE** 通知成员有新版本。

| 工程问题 | 处理方式 | 阅读代码 |
| --- | --- | --- |
| 资料库和星图如何指向同一篇笔记？ | 以资料 ID 关联课程、章节和阅读入口。检索结果按内容类型分流。 | [资料目录](materials-harbor.js) · [学科检索](learning-cosmos.js) |
| 公式排版后，如何定位原来的选句？ | 将公式作为一个单元计数，结合资料版本、段落指纹和选区偏移定位。遇到歧义时保留原引用。 | [选区](src/reader/text-selection.mjs) · [原文定位](src/reader/reading-location.mjs) |
| 为什么插入的图形还能修改？ | 图形同时保存表达式、坐标范围和构造参数。重开时从参数重建图形。 | [图形数据](src/workbench/math-assets.mjs) · [切线和割线](src/workbench/constructions.mjs) · [曲面与几何](src/workbench/spatial-math.mjs) |
| 两个人同时保存怎么办？ | 服务端检查权限和基础版本。过期写入返回冲突，客户端留存恢复稿。 | [客户端](src/workbench/shared-projects.mjs) · [服务端](backend/lib/workbench-projects.js) |

**当前范围**　支持直角坐标、极坐标、显式与隐式曲面及关联几何构造。曲面采用数值采样，范围和精度会影响细节。共建按画板版本同步，尚不支持多人逐笔合并。

## 技术难点

### 讲义修订后的批注归属

假设讲义的例题和答案里各有一个内容完全相同的段落，学生给例题中的那一段写了批注。修订时删掉了例题，新版里恰好只剩一处匹配。直接跳过去，就会把原来的笔记挂到答案上。

**先确认段落，再恢复选区。** 保存批注时，阅读器记录资料 ID、版本、段落标识、内容指纹和相同段落在原版中的出现次数。指纹同时考虑文字和段落类型。选中具体词句时，还会保留起止位置、所选文字及两侧的上下文。

| 讲义发生的变化 | 点击「回到批注原文」时的处理 |
| --- | --- |
| 只改字号或分页，原文版本相同 | 按段落标识和指纹找到原段落。 |
| 前面插入一节，原段落未变 | 只有相同指纹在两版中都只出现一次，才自动跳到新位置。 |
| 旧版两处相同，新版仅剩一处 | 返回 `ambiguous`，保留原摘录，避免把笔记移到另一处。 |
| 原段落曾经唯一，现在被改写或删除 | 找不到原指纹时返回 `missing`，展示保存的摘录供核对。 |

段落定位成功后，阅读器还要核对选中文字与前后文。排版时把行内公式当作一个整体，跳过辅助朗读节点，防止重复计数。若选区核对失败，只回到段落，不强行高亮。私人批注与共享讨论分别保存，共享讨论仅展示当前资料版本的内容。

[段落锚点](src/reader/reading-location.mjs#L50-L72) · [选区校验](src/reader/text-selection.mjs#L39-L71) · [无法定位时显示原摘录](material-reader.js#L751-L761) · [修订与重复段落测试](scripts/reading-location.test.mjs#L18-L28)

> [独立的纯文本选区迁移实验](https://github.com/Zzlian1225/zzlian/blob/main/shuliqianzhi/engineering.md#批注定位)进一步研究段落内部改写后如何重新寻找原句。它没有接入本站的笔记数据库，实验结果与阅读器测试分开记录。

### 画板并发保存

两位同学都打开第 7 版画板。甲先保存为第 8 版，乙随后提交的仍是第 7 版上的修改。服务端在同一事务中检查权限和基础版本，向乙返回 HTTP 409 和当前工程。乙的本地草稿保留，方便对照后手动整合。

客户端还要处理另一种覆盖。若甲在等待保存回执时又画了一笔，回执只能确认发送时的内容。客户端比较当前画板和提交时的内容，保留后来新增的笔迹。

[五位编辑者同版提交测试](backend/test/workbench-projects.test.js#L286-L307)要求只产生一个新版本，另四份提交都收到冲突提示。[保存中的本地修改测试](scripts/workbench-shared.test.mjs#L8-L33)覆盖等待回执时继续绘制的情况。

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

## 验证

```sh
npm test
npx playwright install chromium
npm run test:e2e
npm run build
```

[浏览器用例](tests/example.spec.js)会打开讲义、构造切线和割线、核对斜率、插入画板、提交练习并检索同一知识点。构建命令使用当前 Git 提交生成对应源码包，请从独立克隆的仓库运行。

## Roadmap · 当前进展与共建方向

以下方向欢迎提交样例和参与讨论，具体方案可在 [Issues](https://github.com/Zzlian1225/shuli-qianzhi/issues) 中协商。

| 方向 | 已有功能 | 可以一起做的事 |
| --- | --- | --- |
| 课程内容 | 讲义、习题和讨论按课程关联 | 补充一份原创小讲义和同一知识点的配套练习，标注章节与来源。 |
| 原文定位 | 按版本、段落和选区核对原文 | 提供包含重复公式、段落换序的修订样例，标出需要人工判断的情形。 |
| 协作画板 | 整版保存、冲突提示与草稿保护 | 用两人同时修改不同图形的案例，讨论怎样让版本差异更容易辨认。 |

## 参与和许可

欢迎同学和老师分享原创讲义、补充不同解法，也欢迎开发者提交测试或修复。可以从[补充一个原创教学样例](CONTRIBUTING.md)开始。反馈时请提供复现步骤，隐去个人信息，使用有权公开的素材。

[提交问题](https://github.com/Zzlian1225/shuli-qianzhi/issues/new) · [贡献指南](CONTRIBUTING.md) · [邮件联系 zzlian1225@gmail.com](mailto:zzlian1225@gmail.com)

本站的阅读定位、图形构造、资料与练习联动、画板版本同步由项目实现。工作台采用 [Excalidraw](https://github.com/excalidraw/excalidraw)，旧版纸页笔记基于 [PenEcho 0.6.0](https://github.com/penecho/penecho) 修改。开源版保留应用前后端和独立样例，不包含正式站的课程原文、真实题库、成员记录或部署配置。

代码按 [AGPL-3.0-only](LICENSE) 发布。上游声明、字体许可与品牌说明见 [NOTICE](NOTICE)、[字体许可证](assets/fonts/licenses/) 和 [TRADEMARKS.md](TRADEMARKS.md)。
