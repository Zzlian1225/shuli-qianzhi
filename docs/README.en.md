# Shuli Qianzhi · A mathematics study platform

[Visit the site](https://shuliqianzhi.cn/) · [Try the whiteboard](https://shuliqianzhi.cn/workspace.html?create=1) · [中文介绍](../README.md) · [Illustrated guide in Chinese](guide.md) · [System diagrams](architecture.md)

I started Shuli Qianzhi to organize lecture notes and exercises that were scattered across folders and Obsidian. When I shared a screenshot with a classmate, I often had to explain where it came from and which line I was asking about. The project keeps excerpts tied to their sources, plots editable, and discussion close to the mathematics.

The interface and example lessons are in Chinese. You can try the graph editor without an account. Run the local edition for the complete sample course material, or start the full stack to try moderation and collaboration with two accounts.

## What you can do

| Task | Where to start | What to try |
| --- | --- | --- |
| [Organize readings](guide.md#资料管理) | 资料库 · Archive | Browse by course, chapter or source. Contribute Markdown with LaTeX. Owners can import a batch of chapters for review. |
| [Navigate subjects](guide.md#学科导航) | 学习宇宙 · Course map | Explore the Three.js map or search for `割线` (secant) to find a lesson and an exercise together. |
| [Sketch and collaborate](guide.md#绘图笔记与共建) | 魔法笔记 · Whiteboard | Add a clipping with its source or an editable function, surface or triangle. Invite readers or editors to a shared project. |
| [Discuss problems](guide.md#研讨与悬赏) | 社区 · Community | Compare reviewed solutions, post a question and accept an answer, or vote and comment on a study topic. Bounties describe a request and have no payment system. |
| [Annotate a passage](guide.md#阅读与批注) | 批注 · Reader | Select a phrase for a private note. Publish a separate comment to readers of that document. A numbered bubble opens the thread. |
| [Practice and review](guide.md#练习与复盘) | 题库 · Practice | Submit an answer, check the explanation, assemble a worksheet or revisit mistakes and bookmarks from the home page. |

| Browse the archive | Find a related exercise |
| --- | --- |
| ![Course filters and a matching reading](images/archive.png) | ![Search results in the course map](images/search.png) |
| **Edit a graph** | **Ask for an explanation** |
| ![A tangent and a secant](images/calculus.png) | ![Solved and open questions](images/bounty.png) |
| **Discuss a sentence** | **Check the calculation** |
| ![An anchored comment on a passage](images/annotation.png) | ![Worked solution after submission](images/practice.png) |

## Try the secant experiment

1. Open the [whiteboard](https://shuliqianzhi.cn/workspace.html?create=1), choose **函数绘图** and enter `x^2`. Set the x-axis to [−3, 3] and the y-axis to [−2, 6].
2. Use **＋ 切点** to add a tangent at x = 1. Add a secant with **＋ 割线** from x = 1 to x = 2.
3. Move the second point to 1.5. The secant slope changes from 3 to 2.5. Halving the horizontal distance has halved the difference from the tangent slope of 2.
4. Choose **插入图形** to place the figure on the board. Select it and reopen the plot editor to change the parameters. Export your board before switching devices.

### Two more experiments

| Slice a saddle surface | Explore triangle centers |
| --- | --- |
| ![Saddle surface with a movable cross-section](images/surface.png) | ![Triangle with medians, altitudes and circumcircle](images/geometry.png) |
| Under **三维曲面**, enter `x^2-y^2`. Move the cutting plane from x = 0 to x = 1. The peak of the section rises by one unit. Each axis is scaled independently. | Under **平面几何 → 三角形研究**, enable all three constructions. Move C until the centroid, orthocenter and circumcenter meet. Both axes use the same scale. |

[Construct a figure](https://shuliqianzhi.cn/workspace.html?create=1&tool=geometry) from shared points, lines, circles and polygons. Try a [polar rose](https://shuliqianzhi.cn/workspace.html?create=1&tool=polar) or [slice a sphere](https://shuliqianzhi.cn/workspace.html?create=1&tool=implicit). Double-click a plot or hold Ctrl and right-click it to reopen its editor. On a touch screen select the figure and tap **编辑图形**.

Compare the [solid bounded by a plane and a paraboloid](https://shuliqianzhi.cn/workspace.html?create=1&tool=surface&lesson=bowl) with the [intersection of a sphere and an offset cylinder](https://shuliqianzhi.cn/workspace.html?create=1&tool=surface&lesson=pair). Move the cutting plane or change its normal. The three orthographic views can show the solid, the section or the intersection curves. Areas are numerical estimates within the sampling bounds.

Drag to rotate a surface. Pinch or use Ctrl and the mouse wheel to zoom. Export the full `.excalidraw` file to edit the figure on another device.

## System design

![The browser application, on-device data, Node.js API, JSON files, SQLite and SSE](images/system.svg)

- **Discovery.** The [catalog](../src/materials/catalog.mjs) organizes readings by course. The [search index](../learning-cosmos.js) joins results across subjects, chapters, materials and exercises.
- **Reading.** MathJax typesets formulas. The [anchor resolver](../src/reader/reading-location.mjs) checks revisions and block fingerprints before relocating notes.
- **Drawing.** React embeds Excalidraw. The [construction module](../src/workbench/constructions.mjs) computes secants and estimates tangent slopes. The [surface and geometry module](../src/workbench/spatial-math.mjs) samples explicit height functions and recomputes triangle centers as vertices move. Each figure travels with its source parameters in the board file.
- **Storage and collaboration.** Local boards and clippings use IndexedDB. A Node.js service uses JSON files for accounts, contributions and community activity, and SQLite for reading records, paragraph discussions and projects. SSE announces new board revisions. Stale edits keep a local recovery copy. Sharing works with versioned snapshots and does not merge simultaneous strokes.

## Run locally

Use Node.js 24, npm and Git.

```sh
git clone https://github.com/Zzlian1225/shuli-qianzhi.git
cd shuli-qianzhi
npm ci
npm run dev
```

Open the [archive](http://127.0.0.1:5173/#materials) or jump to [the calculus lesson](http://127.0.0.1:5173/material-reader.html?id=postgrad-secant). The default mode uses a local demo identity. The repository includes three original readings and six questions.

For a two-person session run `npm run dev:full`. Sign in at [port 5174](http://127.0.0.1:5174/#login) with the temporary owner credentials printed in the terminal. Copy the daily registration link from the account panel and open it in a private window. Several people can use the same link with different fictional addresses until midnight in Beijing (UTC+8). Project invitations are separate. Development data lives in `~/.shuli-qianzhi-demo/`. Keep development servers on loopback.

Run `npm test` for unit and service tests. Run `npx playwright install chromium` followed by `npm run test:e2e` for browser tests. See the [example walkthrough](../tests/example.spec.js).

[Contributions](../CONTRIBUTING.md) and [feedback](https://github.com/Zzlian1225/shuli-qianzhi/issues) are welcome. If this helps your study group, consider starring the project. Code is available under [AGPL-3.0-only](../LICENSE). The legacy notebook adapts PenEcho 0.6.0. See [upstream credits](../NOTICE) and [security notes](../SECURITY.md).
