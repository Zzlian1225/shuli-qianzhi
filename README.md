# 数理千知 · Shuli Qianzhi

**把讲义里的公式变成可以拖动的图，再用一道题检验自己的理解。**

[在线画一条切线](https://shuliqianzhi.cn/workspace.html?create=1) · [访问数理千知](https://shuliqianzhi.cn/) · [本地运行](#本地运行) · [架构与实现](docs/architecture.md) · [English](docs/README.en.md)

我在复习数学时，常常需要在讲义、草稿纸和题库之间来回切换。截图能留住一个推导，却很容易丢掉它的出处。把图粘进笔记后，换一个参数，又得重新画一遍。我从整理课程资料和练习题开始做数理千知，后来把阅读批注、可编辑的函数图和小组共建放进了同一个网站。

<a href="https://shuliqianzhi.cn/workspace.html?create=1"><img src="docs/images/calculus.png" alt="数理千知函数绘图实测，蓝色抛物线、绿色切线与橙色割线，左侧可以改变端点坐标" width="100%"></a>

### 30 秒试一下

打开[绘图工作台](https://shuliqianzhi.cn/workspace.html?create=1)，无需注册。选择「函数绘图」，输入 `x^2`，将横轴范围设为 `-3` 到 `3`，纵轴设为 `-2` 到 `6`。

1. 点「＋ 切点」，横坐标填 `1`。绿色切线的斜率约为 **2**。
2. 点「＋ 割线」，两个横坐标分别填 `1` 和 `2`。橙色割线的斜率为 **3**。
3. 将右端点拖向左端点。拖到 `1.5` 时斜率为 **2.5**，继续靠近时趋向 **2**。两个点重合时割线没有定义。

点「插入图形」就能在画布上继续推导。选中图形后重新打开函数绘图，仍然可以改表达式和端点。访客画板保存在当前浏览器，换设备前可以导出 `.excalidraw` 文件。正式站的课程资料和共建空间采用邀请注册。

## 从一页讲义到一道练习

以下截图来自这个仓库自带的示例。启动本地版后，在「学习宇宙」搜 **割线**，就能同时找到讲义和练习。

| 阅读与摘录 | 答题与复盘 |
| --- | --- |
| [![割线斜率的推导](docs/images/reading.png)](docs/images/reading.png) | [![同一道题的选项和解析](docs/images/practice.png)](docs/images/practice.png) |
| 选中句子写批注，或裁取一段推导放到画板，保留原文位置。 | 提交答案后核对推导。切换课程或刷新后，可以继续上次的练习。 |

<details>
<summary>展开学习宇宙的跨课程检索实图</summary>

![学习宇宙中按关键词检索讲义和题目](docs/images/search.png)

</details>

## 项目怎么实现

前端以 **JavaScript 和 Vite** 组织多页应用。学习宇宙用 **Three.js** 展示课程关系，阅读器用 **MathJax** 排版公式，绘图工作台通过 **React** 嵌入 **Excalidraw**。后端使用 **Node.js** 内置 HTTP 服务和 **SQLite**，工程更新通过 **SSE** 通知其他成员。

| 具体问题 | 实现思路 | 代码入口 |
| --- | --- | --- |
| 公式渲染后，选中的句子为什么还能找回？ | 把公式视作一个整体，保存段落指纹、文字范围和资料版本。遇到多个候选位置时保留歧义。 | [选区](src/reader/text-selection.mjs) · [定位](src/reader/reading-location.mjs) |
| 如何让别人继续修改我的函数图？ | 保存表达式、坐标范围和构造参数，由它们重建曲线和辅助线。切线斜率用数值法估计。 | [数学图形](src/workbench/math-assets.mjs) · [切线与割线](src/workbench/constructions.mjs) |
| 两个人同时保存怎么办？ | 以版本号校验写入，过期保存返回冲突，本地保留恢复稿。共建按画板版本同步，暂未实现逐笔合并。 | [客户端](src/workbench/shared-projects.mjs) · [服务端](backend/lib/workbench-projects.js) |
| 一张邀请码同时被两人提交怎么办？ | 密码处理完成后再次核验，将新账号和邀请码使用记录一起写入。 | [注册实现](backend/lib/registration-invitations.js) · [并发测试](backend/test/registration-invitations.test.js) |

[查看架构图、数据流和技术取舍 →](docs/architecture.md)

## 本地运行

需要 **Git、Node.js 24 和 npm**。建议使用桌面浏览器。

```sh
git clone https://github.com/Zzlian1225/shuli-qianzhi.git
cd shuli-qianzhi
npm ci
npm run dev
```

打开 [本地首页](http://127.0.0.1:5173/) 或 [《割线如何变成切线》](http://127.0.0.1:5173/material-reader.html?id=postgrad-secant)。默认使用本地演示身份，随附高等数学、实变函数和数据分析三篇原创示例与六道练习。无需邀请码、数据库服务或 AI 密钥。

### 体验邀请注册与共建

```sh
npm run dev:full
```

打开 [本地登录页](http://127.0.0.1:5174/#login)，用终端显示的临时站长账号登录。点击右上角账号生成邀请链接，用另一个浏览器或隐私窗口打开并注册。回到站长画板，在「共建」中创建工程并邀请新账号，然后在对方的「共建」面板接受邀请。编辑完成后点「同步修改」提交新版本。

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
