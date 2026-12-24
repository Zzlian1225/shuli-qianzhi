const fs = require("node:fs");
const path = require("node:path");

class JsonStore {
  constructor(directory) {
    this.directory = directory;
    fs.mkdirSync(this.directory, { recursive: true });
  }

  fileFor(collection) {
    const safeName = String(collection).replace(/[^a-z0-9_-]/gi, "");
    if (!safeName) throw new Error("Invalid collection name.");
    return path.join(this.directory, `${safeName}.json`);
  }

  read(collection, fallback) {
    const file = this.fileFor(collection);
    if (!fs.existsSync(file)) return fallback;
    try {
      return JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      return fallback;
    }
  }

  readStrict(collection, fallback) {
    try {
      return JSON.parse(fs.readFileSync(this.fileFor(collection), "utf8"));
    } catch (error) {
      if (error.code === "ENOENT") return fallback;
      throw Object.assign(new Error("账号数据暂时无法读取，请稍后重试。"), {status:503});
    }
  }

  write(collection, value) {
    const file = this.fileFor(collection);
    const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, "utf8");
    fs.renameSync(temp, file);
  }
}

module.exports = {
  JsonStore,
};
