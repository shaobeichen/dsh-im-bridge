// 生命周期回归测试：init 期间被卸载，不得抛 INACTIVE_EFFECT（issue #7）。
//
// 现场：启动期 profile 会被重组，插件刚构造、init 还停在 await 上就被 dispose。
// 旧实现会在 init 恢复后继续 ctx.on(...)，cordis 抛 INACTIVE_EFFECT；该错误沿
// _ready 冒泡成 fatal load failure，整个 Host 退出（实测：双击后 90 秒无响应）。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Context } from '@deepseek-ai/cordis';

import ImRuntime from '../lib/index.js';

function makeCtx() {
  const ctx = new Context();
  // inject = ['agents']：先 provide 才能被插件注入（ctx.set 要求已 provide）。
  ctx.provide('agents', {});
  return ctx;
}

const makeCfg = () => ({ storeDir: mkdtempSync(join(tmpdir(), 'im-life-')) });

/** 捕获实例：ctx.get('im') 在卸载后不可用，测试需要直接持有引用。 */
function traced() {
  const box = {};
  class Traced extends ImRuntime {
    constructor(...args) {
      super(...args);
      box.im = this;
    }
  }
  return { Traced, box };
}

test('init 期间被卸载：不抛 INACTIVE_EFFECT，也不再挂载审批/通知', async () => {
  const ctx = makeCtx();
  const { Traced, box } = traced();
  const handle = ctx.plugin(Traced, makeCfg());

  // 构造在下一个 microtask 才发生；让出一拍后 init 正停在第一个 await（map.load，
  // 真正的 fs I/O）上，此时卸载即复现现场。
  await Promise.resolve();
  assert.ok(box.im, '插件应已构造');
  await handle.dispose();
  await box.im.whenReady(); // 旧实现：这里 reject INACTIVE_EFFECT

  assert.equal(box.im.approvals, undefined, '卸载后不应再 mount 审批门');
  assert.equal(box.im.notify, undefined, '卸载后不应再 mount 通知总线');
  assert.deepEqual(box.im._dispose, []);
});

test('正常生命周期：加载完成 → 卸载不报错', async () => {
  const ctx = makeCtx();
  const { Traced, box } = traced();
  const handle = ctx.plugin(Traced, makeCfg());

  await handle.await();
  await box.im.whenReady();
  assert.ok(box.im.approvals, '正常加载应挂载审批门');
  assert.ok(box.im.notify, '正常加载应挂载通知总线');

  await handle.dispose();
  assert.deepEqual(box.im._dispose, [], '卸载后 disposables 应清空');
});
