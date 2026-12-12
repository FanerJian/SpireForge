// 跨语言契约守护：前端 invoke 名、Rust 命令声明与注册清单必须一致。
// 拼写漂移不会在编译期暴露（invoke 接收的是字符串），只会在运行时静默失败，
// 因此这里做三向核对：
//   1. 命令模块里声明的 #[tauri::command] 必须全部出现在 generate_handler 清单中；
//   2. 清单内不得有重复条目（Tauri 会 panic）；
//   3. 前端 invoke 的命令名必须存在于清单中。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const commandsDir = path.join(root, 'editor/src-tauri/src/commands');
const libPath = path.join(root, 'editor/src-tauri/src/lib.rs');
const tauriTs = path.join(root, 'editor/src/lib/tauri.ts');

// ---- 1. 命令模块里声明的命令 ----
const declared = new Map(); // name -> file
for (const file of fs.readdirSync(commandsDir).filter((f) => f.endsWith('.rs'))) {
  const text = fs.readFileSync(path.join(commandsDir, file), 'utf8');
  for (const match of text.matchAll(/#\[tauri::command\][\s\S]{0,240}?pub (?:async )?fn (\w+)/g)) {
    const name = match[1];
    assert.ok(!declared.has(name), `命令 ${name} 同时在 ${declared.get(name)} 与 ${file} 中声明`);
    declared.set(name, file);
  }
}

// ---- 2. 注册清单 ----
const lib = fs.readFileSync(libPath, 'utf8');
const start = lib.indexOf('generate_handler![');
assert.ok(start >= 0, 'lib.rs 缺少 generate_handler 清单');
const registry = lib.slice(start, lib.indexOf('])', start));
const registered = [...registry.matchAll(/commands::(\w+)::(\w+)/g)].map((m) => ({ module: m[1], name: m[2] }));

const seen = new Set();
for (const { name } of registered) {
  assert.ok(!seen.has(name), `注册清单重复登记命令 ${name}（Tauri 会在启动时 panic）`);
  seen.add(name);
}

for (const [name, file] of declared) {
  assert.ok(seen.has(name), `${file} 中的命令 ${name} 未加入 generate_handler 清单`);
}
assert.equal(registered.length, declared.size, `清单 ${registered.length} 条，声明 ${declared.size} 条`);

// ---- 3. 前端调用面 ----
const frontend = fs.readFileSync(tauriTs, 'utf8');
const invoked = new Set([...frontend.matchAll(/invoke(?:<[^>]*>)?\(\s*'(\w+)'/g)].map((m) => m[1]));
for (const name of invoked) {
  assert.ok(seen.has(name), `前端 invoke('${name}') 在 Rust 清单中不存在`);
}

// 命令都在 commands/ 子模块里，路径必须与所在模块一致，便于按领域定位。
for (const { module, name } of registered) {
  assert.equal(declared.get(name), `${module}.rs`, `命令 ${name} 声明在 ${declared.get(name)}，但清单登记为 commands::${module}`);
}

const domains = new Set(registered.map((r) => r.module));
console.log(`PASS: ${registered.length} commands across ${domains.size} domains (${[...domains].sort().join(', ')}); frontend invokes ${invoked.size}`);
