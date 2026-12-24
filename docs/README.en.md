# Shuli Qianzhi · Interactive math workspace

[Try the graph editor](https://shuliqianzhi.cn/workspace.html?create=1) · [中文介绍](../README.md) · [Architecture diagrams](architecture.md)

While studying mathematics I kept moving between lecture notes, a sketchpad and practice problems. A screenshot rarely told me where a proof came from, and changing a parameter meant drawing the graph again. Shuli Qianzhi keeps the source location of a clipping and the construction of a graph with the objects on the board.

![A parabola with a tangent and a secant](images/calculus.png)

## Try it without an account

Open the [whiteboard](https://shuliqianzhi.cn/workspace.html?create=1) and click **函数绘图** (plot). Enter `x^2`. Set the x-axis to [−3, 3] and the y-axis to [−2, 6]. Use **＋ 切点** to add a tangent at x = 1. Then add a secant with **＋ 割线** from x = 1 to x = 2. Drag the second point toward the first and watch the slope approach 2. The editor keeps the function editable when exported and reopened.

The interface and examples are in Chinese. The public site requires an invitation for course materials and shared projects. You can run the sample lessons, six practice problems and all application services on your own computer.

## Run locally

Use Node.js 24, npm and Git.

```sh
git clone https://github.com/Zzlian1225/shuli-qianzhi.git
cd shuli-qianzhi
npm ci
npm run dev
```

Open [the calculus lesson](http://127.0.0.1:5173/material-reader.html?id=postgrad-secant). The default mode uses a local demo identity. For the full stack, run `npm run dev:full` and sign in at [port 5174](http://127.0.0.1:5174/#login) with the temporary local owner credentials printed in your terminal. Use fictional addresses. Data stays under `~/.shuli-qianzhi-demo/`. Keep development servers on loopback.

## Engineering notes

- **Reading** · MathJax typesets the text. The [anchor resolver](../src/reader/reading-location.mjs) uses document revisions and block fingerprints to avoid silently reattaching notes to the wrong paragraph.
- **Drawing** · A React integration embeds Excalidraw. A [numeric geometry layer](../src/workbench/constructions.mjs) builds tangents and secants from sampled functions. IndexedDB stores private boards.
- **Sharing** · Node.js and SQLite coordinate project roles and revision checks. SSE signals updates. Conflicting edits keep a local recovery copy. Sync operates on versioned snapshots.
- **Discovery** · A Three.js course map and a text search lead into the same reading and exercise flows.

Run `npm test` for unit and service tests. Run `npx playwright install chromium` followed by `npm run test:e2e` for browser tests. See the [example walkthrough](../tests/example.spec.js).

Contributions and feedback are welcome. If this is useful for your study group, consider starring the project. Code is available under [AGPL-3.0-only](../LICENSE). The legacy notebook adapts PenEcho 0.6.0. See [upstream credits](../NOTICE) and [security notes](../SECURITY.md).
