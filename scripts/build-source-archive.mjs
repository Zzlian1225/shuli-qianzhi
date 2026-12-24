import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const output = path.join(root, "dist", "source");
fs.mkdirSync(output, { recursive: true });
const target = path.join(output, "shuli-qianzhi-source.tar.gz");
// Never package the enclosing repository if this project came from a ZIP.
const gitRoot = execFileSync("git", ["rev-parse", "--show-toplevel"], {cwd:root,encoding:"utf8"}).trim();
if (fs.realpathSync(gitRoot) !== fs.realpathSync(root)) throw new Error("Build from a standalone git clone of shuli-qianzhi.");
execFileSync("git", ["archive", "--format=tar.gz", `--output=${target}`, "HEAD"], { cwd: root, stdio: "inherit" });
if (!fs.existsSync(target) || fs.statSync(target).size < 1024) throw new Error("corresponding source archive was not created");
process.stdout.write(`${target}\n`);
