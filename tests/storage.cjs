// Standalone local FitLog compatibility checks. Run with node tests/storage.cjs
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');

const url = new URL(process.env.URL || 'http://127.0.0.1:8090/index.html');
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname), 'Only local test servers are permitted');
const keys = {
  logs: 'fitlog_v2_data', library: 'fitlog_lib_v2', banner: 'fitlog_banner',
  draft: 'fitlog_editor_draft', theme: 'fitlog_theme',
};
const library = [
  {id: '1', name: '杠铃卧推', group: '胸部'},
  {id: '1700000000000', name: '自定义划船 A&B', group: '背部'},
];
const sleep = {start: '23:13', end: '07:04', dreams: 2, wakes: 1, tiredness: 'normal'};
const workout = {
  id: '1700000000100', date: '2025-12-31', mood: '🔥', weight: 63.5, bodyFat: 17.1,
  notes: '保留 "备注" & 原始数据', sleep, legacyExtra: {keep: true},
  exercises: [{...library[1], sets: [{weight: 32.5, reps: 7}, {weight: 30, reps: 9}]}],
};
const sleepOnly = {
  id: '1700000000200', date: '2026-01-01', mood: '😊', exercises: [], notes: '',
  weight: null, bodyFat: null, sleep: {...sleep, start: '00:04'},
};
const draft = {
  id: '1700000000300', date: '2026-01-02', mood: '😊', weight: 62, bodyFat: null,
  notes: '未完成的第二次训练', exercises: [{...library[0], sets: [{weight: 40, reps: 8}]}],
  sleep: {...sleep, start: '23:00'},
};
const logs = [workout, sleepOnly];
const seed = {
  [keys.logs]: JSON.stringify(logs, null, 1),
  [keys.library]: JSON.stringify(library),
  [keys.draft]: JSON.stringify(draft),
  [keys.banner]: '今天练背 💪',
  [keys.theme]: 'dark',
  other_project: 'do not modify',
};
const snapshot = p => p.evaluate(() => Object.fromEntries(Object.entries(localStorage)));
const state = p => p.evaluate(() => Data.state);
const reload = p => p.reload({waitUntil: 'domcontentloaded'});
const settle = p => p.waitForTimeout(700); // exceed legacy 500 ms draft debounce
const cases = [];
const test = (label, run, changes = {}) => cases.push({label, run, changes});
const noDraft = {[keys.draft]: null};

test('v3 five keys load without rewrites and survive reload', async p => {
  for (let i = 0; i < 2; i++) {
    if (i) await reload(p);
    const app = await state(p);
    assert.deepEqual(app.logs, logs);
    assert.deepEqual(app.library, library);
    assert.equal(app.banner, seed[keys.banner]);
    assert.equal(await p.evaluate(() => document.documentElement.classList.contains('dark')), true);
    const stored = await snapshot(p);
    for (const [k, v] of Object.entries(seed)) assert.equal(stored[k], v, k);
  }
});

test('JSON download contains the old workout, sleep-only day and custom library', async p => {
  await p.evaluate(() => {
    Object.defineProperty(navigator, 'share', {configurable: true, value: undefined});
    Object.defineProperty(navigator, 'canShare', {configurable: true, value: undefined});
  });
  const [download] = await Promise.all([
    p.waitForEvent('download', {timeout: 5000}), p.evaluate(() => exportJSON()),
  ]);
  const backup = JSON.parse(await fs.readFile(await download.path(), 'utf8'));
  assert.deepEqual(backup.logs, logs);
  assert.deepEqual(backup.library, library);
  assert.equal(backup.banner, seed[keys.banner]);
  if ('draft' in backup) assert.deepEqual(backup.draft, draft);
  if ('theme' in backup) assert.equal(backup.theme, 'dark');
  console.log('  Backup fields:', Object.keys(backup).join(', '));
  assert.equal((await snapshot(p))[keys.logs], seed[keys.logs]);
});

test('editing a saved log preserves a separate unfinished draft', async p => {
  await p.evaluate(id => {
    Editor.open(id);
    document.querySelector('#edit-notes').value = '修改历史备注';
    Editor.handleInput();
  }, workout.id);
  await settle(p);
  assert.deepEqual(JSON.parse((await snapshot(p))[keys.draft]), draft);
  await p.evaluate(() => Editor.save());
  await settle(p);
  await reload(p);
  const saved = (await state(p)).logs;
  assert.equal(saved.length, 2);
  assert.deepEqual(saved.find(l => l.id === workout.id), {...workout, notes: '修改历史备注'});
  assert.deepEqual(saved.find(l => l.id === sleepOnly.id), sleepOnly);
  assert.deepEqual(JSON.parse((await snapshot(p))[keys.draft]), draft);
});

test('resume legacy draft, save immediately, no delayed draft resurrection', async p => {
  const current = await p.evaluate(() => { Editor.open(); return Editor.current; });
  assert.deepEqual(current, draft);
  await p.evaluate(() => {
    document.querySelector('#edit-notes').value = '完成训练';
    Editor.handleInput();
    Editor.save();
  });
  await settle(p);
  await reload(p);
  const app = await state(p);
  assert.equal(app.logs.length, 3);
  assert.deepEqual(app.logs.find(l => l.id === draft.id), {...draft, notes: '完成训练'});
  assert.deepEqual(app.logs.filter(l => l.id !== draft.id), logs);
  assert.equal((await snapshot(p))[keys.draft], undefined);
});

test('add an exercise, close, reload, finish the session and reload again', async p => {
  await p.evaluate(() => {
    Editor.open();
    Editor.addExercise('1');
    const set = Editor.current.exercises[0].sets[0];
    set.weight = 42.5;
    set.reps = 12;
    document.querySelector('#edit-notes').value = '新建后中断';
    Editor.handleInput();
    Editor.close();
  });
  await settle(p);
  await reload(p);
  const resumed = await p.evaluate(() => { Editor.open(); return Editor.current; });
  assert.equal(resumed.notes, '新建后中断');
  assert.equal(resumed.exercises[0].name, library[0].name);
  assert.equal(resumed.exercises[0].sets[0].weight, 42.5);
  assert.equal(resumed.exercises[0].sets[0].reps, 12);
  await p.evaluate(() => Editor.save());
  await settle(p);
  await reload(p);
  const saved = (await state(p)).logs;
  assert.equal(saved.length, 3);
  assert.deepEqual(saved.filter(l => l.id !== resumed.id), logs);
  const added = saved.find(l => l.id === resumed.id);
  assert.equal(added.notes, resumed.notes);
  assert.deepEqual(added.exercises, resumed.exercises);
  assert.equal((await snapshot(p))[keys.draft], undefined);
}, noDraft);

const fresh = { [keys.library]: null, [keys.logs]: null, ...noDraft };
test('the hidden sleep page is absent from navigation and journal summaries', async p => {
  assert.equal(await p.locator('nav button:visible').count(),4);
  assert.equal(await p.locator('[data-nav="sleep"]').isVisible(),false);
  await p.evaluate(() => Router.switchTo('sleep'));
  assert.equal(await p.evaluate(()=>Router.current),'home');
  assert.doesNotMatch(await p.locator('#log-list').innerText(),/睡眠/);
  assert.equal(await p.locator('.entry').count(),1);
  assert.deepEqual((await state(p)).logs,logs);
});

test('previewing 240 new exercises preserves custom names and previous removals', async p => {
  const items = await p.evaluate(() => catalog());
  assert.equal(items.length, library.length + 240);
  assert.deepEqual(items.slice(0,2), library);
  assert.ok(!items.some(i=>i.id === '2'));
  assert.equal((await snapshot(p))[keys.library],seed[keys.library]);
  await p.click('[data-nav=library]');
  await p.fill('#lib-search','负重引体向上');
  await p.click('[data-lib-del]');
  await reload(p);
  const updated = await p.evaluate(()=>catalog());
  assert.deepEqual(updated.slice(0,2),library);
  assert.ok(!updated.some(i=>i.name === '负重引体向上'));
  assert.deepEqual((await state(p)).logs,logs);
});

test('all presets have usable fields and multiple sessions share distinct muscle dots', async p => {
  const results = await p.evaluate(() => {
    const items = catalog();
    const groupExamples = GROUPS.map(group => items.find(x => x.group===group));
    const makeLog = (list,n) => ({id:'test'+n, date:getToday(), exercises:list.map(x => ({
      ...x, measure:defaultMode(x), sets:[newSet(defaultMode(x))]
    }))});
    Data.saveLogs([makeLog(groupExamples.slice(0,4),1),makeLog(groupExamples.slice(2),2)]);
    renderDashboard();
    return [items.length,new Set(items.map(x=>x.name)).size,new Set(items.map(x=>x.id)).size,
      new Set(items.map(x=>defaultMode(x))).size,items.every(x=>MODES[defaultMode(x)].fields.length > 0)];
  });
  assert.deepEqual(results,[270,270,270,11,true]);
  const colors = selector => p.locator(selector).evaluateAll(nodes=>nodes.map(n=>getComputedStyle(n).backgroundColor));
  const week = await colors('#week .today .group-dot');
  assert.equal(new Set(week).size,10);
  await p.click('[data-nav=calendar]');
  assert.deepEqual(await colors('#calendar-days .today .group-dot'),week);
  assert.deepEqual(await colors('#calendar-legend .group-dot'),week);
  assert.equal(await p.locator('#calendar-detail .entry').count(),2);
}, fresh);

test('planks, pull-ups and running keep their units through draft, save and reload', async p => {
  await p.click('#btn-new-workout');
  const add = async (name,id) => {
    await p.fill('#edit-lib-search',name);
    await p.click('[data-editor-addex="'+id+'"]');
  };
  await add('平板支撑',26);
  assert.equal(await p.locator('#edit-exercises input').count(),1);
  await p.fill('[data-editor-set="0:0:seconds"]','60');
  await p.click('[data-editor-addset="0"]');
  assert.equal(await p.inputValue('[data-editor-set="0:1:seconds"]'),'60');
  await add('引体向上',6);
  assert.match(await p.locator('#edit-exercises').innerText(),/额外负重/);
  await p.fill('[data-editor-set="1:0:reps"]','8');
  await p.click('[data-editor-addset="1"]');
  await p.fill('[data-editor-set="1:1:weight"]','5');
  await add('跑步机',27);
  await p.fill('[data-editor-set="2:0:minutes"]','25');
  await p.fill('[data-editor-set="2:0:km"]','4.5');
  await reload(p);
  await p.click('#btn-new-workout');
  assert.equal(await p.inputValue('[data-editor-set="0:0:seconds"]'),'60');
  await p.click('#btn-editor-save');
  await reload(p);
  const text = await p.locator('#log-list').innerText();
  for (const expected of ['60 秒','自重 × 8 次','+5 kg × 8 次','25 分钟','4.5 km']) assert.ok(text.includes(expected),text);
  assert.equal(await p.evaluate(()=>calcVolume(Data.state.logs[0])),40);
  assert.deepEqual((await state(p)).logs[0].exercises.map(x=>x.measure),['seconds','weighted','distance']);
},fresh);

test('library defaults and a one-workout override remain independent', async p => {
  await p.click('[data-nav=library]');
  await p.fill('#lib-search','杠铃卧推');
  await p.locator('[data-lib-measure]').first().selectOption('timedLoad');
  await reload(p);
  await p.evaluate(()=>{Editor.open();Editor.addExercise('1')});
  assert.equal(await p.inputValue('[data-set-mode="0"]'),'timedLoad');
  await p.fill('[data-editor-set="0:0:seconds"]','37');
  await p.selectOption('[data-set-mode="0"]','strength');
  await p.selectOption('[data-set-mode="0"]','timedLoad');
  assert.equal(await p.inputValue('[data-editor-set="0:0:seconds"]'),'37');
  await p.selectOption('[data-set-mode="0"]','reps');
  await p.fill('[data-editor-set="0:0:reps"]','8');
  await p.click('#btn-editor-save');
  assert.equal(await p.evaluate(()=>defaultMode(catalog()[0])),'timedLoad');
  assert.equal((await state(p)).logs[0].exercises[0].measure,'reps');
},fresh);

test('QuotaExceededError keeps the draft and allows a retry without duplicates', async p => {
  await p.evaluate(key => {
    Editor.open();
    const write = Storage.prototype.setItem;
    window.restoreWrite = () => { Storage.prototype.setItem = write; };
    Storage.prototype.setItem = function(k, v) {
      if (k === key) throw new DOMException('Simulated quota exceeded', 'QuotaExceededError');
      return write.call(this, k, v);
    };
    Editor.save();
  }, keys.logs);
  await settle(p);
  const stored = await snapshot(p);
  assert.equal(stored[keys.logs], seed[keys.logs]);
  assert.deepEqual(JSON.parse(stored[keys.draft]), draft);
  assert.deepEqual((await state(p)).logs, logs);
  assert.equal(await p.evaluate(() => Editor.current?.id), draft.id);
  await p.evaluate(() => { window.restoreWrite(); Editor.save(); });
  await settle(p);
  await reload(p);
  const saved = (await state(p)).logs;
  assert.equal(saved.length, 3);
  assert.deepEqual(saved.find(l => l.id === draft.id), draft);
  assert.equal((await snapshot(p))[keys.draft], undefined);
});

for (const bad of ['[{"id":"broken",', '{"unexpected":"shape"}']) {
  test('invalid log payload is never replaced: ' + bad, async p => {
    assert.equal((await snapshot(p))[keys.logs], bad);
    await p.evaluate(() => {
      Editor.open();
      if (!Editor.current) return; // explicit read-only mode
      if (!Editor.current.exercises.length) Editor.addExercise('1');
      Editor.save();
    });
    await settle(p);
    const stored = await snapshot(p);
    assert.equal(stored[keys.logs], bad);
    assert.deepEqual(JSON.parse(stored[keys.draft]), draft);
    assert.equal(stored[keys.library], seed[keys.library]);
    await reload(p);
    assert.equal((await snapshot(p))[keys.logs], bad);
  }, {[keys.logs]: bad});
}

test('a stale legacy draft cannot overwrite the saved workout with the same id', async p => {
  await p.evaluate(() => {
    Editor.open();
    document.querySelector('#edit-notes').value = '另存一份';
    Editor.handleInput();
    Editor.save();
  });
  await reload(p);
  const all = (await state(p)).logs;
  assert.deepEqual(all.find(l => l.id === workout.id), workout);
  assert.equal(all.length, 3);
  assert.notEqual(all.find(l => l.notes === '另存一份').id, workout.id);
}, {[keys.draft]: JSON.stringify(workout)});

test('a newer change from a different window survives a stale edit', async p => {
  const newer = JSON.stringify([{...workout, notes: '更新后的记录'}, sleepOnly]);
  await p.evaluate(({id, key, newer}) => {
    Editor.open(id);
    localStorage.setItem(key, newer);
    Editor.save();
  }, {id: workout.id, key: keys.logs, newer});
  assert.equal((await snapshot(p))[keys.logs], newer);
  assert.equal(await p.evaluate(() => Editor.current?.id), workout.id);
});

test('restoring a v3 backup keeps the theme and unfinished local draft', async p => {
  const backup = {version:'3.0', logs:[sleepOnly], library:library.slice(0,1), banner:'旧版备份'};
  await Promise.all([
    p.waitForEvent('load'),
    p.setInputFiles('#import-file', {name:'v3.json', mimeType:'application/json', buffer:Buffer.from(JSON.stringify(backup))})
  ]);
  const app = await state(p);
  assert.deepEqual(app.logs, backup.logs);
  assert.deepEqual(app.library, backup.library);
  assert.equal(app.banner, backup.banner);
  assert.deepEqual(app.draft, draft);
  assert.equal(app.theme, 'dark');
});

test('a partial restore is rolled back if the library cannot be written', async p => {
  const before = await snapshot(p);
  await p.evaluate(async key => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function(k, v) {
      if (k === key) throw new DOMException('Simulated quota exceeded', 'QuotaExceededError');
      return write.call(this, k, v);
    };
    const file = new File([JSON.stringify({logs: [], library: []})], 'backup.json');
    await importJSON({files:[file]});
  }, keys.library);
  assert.deepEqual(await snapshot(p), before);
  assert.deepEqual((await state(p)).logs, logs);
});

test('clearing FitLog leaves other same-origin data untouched', async p => {
  await Promise.all([p.waitForEvent('load'), p.evaluate(() => clearFitlog())]);
  assert.deepEqual(await snapshot(p), {other_project:seed.other_project});
});

// Freeze each document independently. Advance the next clock while this page is
// still frozen, so no interval can fire before the app reopens.
async function timerClock(p) {
  const install = () => {
    const now = Number(sessionStorage.getItem('testTimerNow')) || 1800000000000;
    Date.now = () => now;
  };
  await p.addInitScript(install);
  await p.evaluate(install);
  return async seconds => {
    await p.evaluate(s => sessionStorage.setItem('testTimerNow', Date.now() + s * 1000), seconds);
    await reload(p);
  };
}

test('timer presets are 2–5 minutes and reset keeps the chosen duration', async p => {
  const reopen = await timerClock(p);
  await p.click('#quick-timer');
  assert.deepEqual(await p.locator('[data-timer-set]').evaluateAll(
    buttons => buttons.map(b => Number(b.dataset.timerSet))), [120,180,240,300]);
  await p.click('[data-timer-set="300"]');
  await p.click('#btn-timer-action');
  await p.click('#btn-timer-reset');
  await reopen(40);
  assert.deepEqual(await p.evaluate(() => [Timer.deadline, Timer.remaining]), [null, 300]);
});

test('closing the timer and reopening the app uses the original deadline', async p => {
  const reopen = await timerClock(p);
  await p.click('#quick-timer');
  await p.click('[data-timer-set="240"]');
  await p.click('#btn-timer-action');
  await p.click('#btn-timer-close');
  const before = await snapshot(p);
  await reopen(75);
  assert.equal(await p.textContent('#timer-display'), '2:45');
  assert.equal(await p.evaluate(() => Timer.remaining), 165);
  assert.deepEqual(await snapshot(p), before);
  for (const [key, value] of Object.entries(seed)) assert.equal(before[key], value, key);
});

test('paused rest time survives reload and resumes without counting the pause', async p => {
  const reopen = await timerClock(p);
  await p.evaluate(() => { Timer.set(180); Timer.toggle(); });
  await reopen(35);
  await p.evaluate(() => Timer.toggle());
  await reopen(600);
  assert.deepEqual(await p.evaluate(() => [Timer.deadline, Timer.remaining]), [null, 145]);
  await p.evaluate(() => Timer.toggle());
  await reopen(60);
  assert.equal(await p.evaluate(() => Timer.remaining), 85);
});

test('a countdown that expired while away notifies only on the first return', async p => {
  const reopen = await timerClock(p);
  await p.evaluate(() => { Timer.set(120); Timer.toggle(); });
  await reopen(130);
  assert.match(await p.textContent('#toasts'), /休息结束/);
  assert.equal(await p.evaluate(() => Timer.deadline), null);
  await reopen(1);
  assert.doesNotMatch(await p.textContent('#toasts'), /休息结束/);
});


(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_BIN, headless: true,
  });
  let passed = 0;
  try {
    for (const {label, run, changes} of cases) {
      const localStorage = Object.entries({...seed, ...changes})
        .filter(([, value]) => value !== null).map(([name, value]) => ({name, value}));
      const context = await browser.newContext({
        viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true,
        locale: 'zh-CN', timezoneId: 'Asia/Shanghai', acceptDownloads: true,
        storageState: {cookies: [], origins: [{origin: url.origin, localStorage}]},
      });
      try {
        await context.route('**/*', route => {
          const u = new URL(route.request().url());
          return u.origin === url.origin ? route.continue() : route.abort();
        });
        const page = await context.newPage();
        page.setDefaultTimeout(6000);
        const errors = [];
        page.on('pageerror', e => errors.push(e.message));
        page.on('dialog', dialog => dialog.accept());
        const response = await page.goto(url.href, {waitUntil: 'load'});
        assert.ok(response.ok(), 'HTTP ' + response.status());
        await run(page);
        assert.equal((await snapshot(page)).other_project, seed.other_project);
        assert.deepEqual(errors, [], 'Unexpected browser errors: ' + errors.join(' / '));
        passed++;
        console.log('✓', label);
      } catch (error) {
        console.error('✗', label, '\n', error.stack || error);
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
  console.log(passed + '/' + cases.length + ' compatibility checks passed.');
  if (passed !== cases.length) process.exitCode = 1;
})().catch(e => { console.error(e); process.exitCode = 1; });
