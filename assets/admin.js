/* ============================================================
 * admin.js — 控制台
 * ============================================================ */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const S = () => Store.state;

  function esc(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /* ---------------- Tab ---------------- */

  function bindNav() {
    $('admin-nav').addEventListener('click', (e) => {
      const btn = e.target.closest('.nav-item');
      if (!btn) return;
      document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b === btn));
      const tab = btn.dataset.tab;
      document.querySelectorAll('.tab-panel').forEach((p) => {
        p.classList.toggle('active', p.dataset.panel === tab);
      });
      if (tab === 'records') renderWinners();
      if (tab === 'secret') renderSecret();
      if (tab === 'employees') renderEmployees();
      if (tab === 'prizes') renderPrizes();
    });
    $('btn-back-stage').addEventListener('click', () => { location.hash = ''; });
  }

  /* ---------------- 总览 ---------------- */

  function renderOverview() {
    const s = S();
    const won = s.winners.length;
    const inactive = s.employees.filter((e) => e.active === false).length;
    const activeCount = s.employees.length - inactive;
    const remainPrizes = s.prizes.reduce((sum, p) => sum + Math.max(0, p.qty - Store.prizeWonCount(p.id)), 0);
    $('overview-strip').innerHTML = `
      <div class="stat-card"><div class="num">${activeCount}</div><div class="lbl">参与抽奖人数${inactive ? `（${inactive} 人不参与）` : ''}</div></div>
      <div class="stat-card"><div class="num">${s.prizes.length}</div><div class="lbl">奖项种类</div></div>
      <div class="stat-card"><div class="num">${won}</div><div class="lbl">已中奖人次</div></div>
      <div class="stat-card"><div class="num">${remainPrizes}</div><div class="lbl">剩余奖品份数</div></div>`;
  }

  /* ---------------- 导入 ---------------- */

  function setResult(id, msg, isError) {
    const el = $(id);
    el.textContent = msg;
    el.className = 'import-result' + (isError ? ' error' : '');
  }

  function bindImport() {
    $('btn-pick-employees').addEventListener('click', () => $('file-employees').click());
    $('btn-pick-prizes').addEventListener('click', () => $('file-prizes').click());

    $('file-employees').addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      setResult('result-employees', '正在解析…');
      try {
        const r = await Store.importEmployees(file);
        setResult('result-employees', `导入完成：新增 ${r.added} 人，更新 ${r.updated} 人${r.skipped ? `，跳过空行 ${r.skipped}` : ''}${r.inactive ? `，${r.inactive} 人标记为不参与` : ''}，当前共 ${r.total} 人。`);
        renderAll();
      } catch (err) {
        setResult('result-employees', '导入失败：' + err.message, true);
      }
      e.target.value = '';
    });

    $('file-prizes').addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      setResult('result-prizes', '正在解析图片与表格…');
      try {
        const r = await Store.importPrizes(file);
        setResult('result-prizes', `导入完成：${r.count} 个奖项，其中 ${r.withImage} 个含图片。`);
        renderAll();
      } catch (err) {
        setResult('result-prizes', '导入失败：' + err.message, true);
      }
      e.target.value = '';
    });

    [['drop-employees', 'file-employees'], ['drop-prizes', 'file-prizes']].forEach(([zoneId, inputId]) => {
      const zone = $(zoneId);
      zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('drag'); });
      zone.addEventListener('dragleave', () => zone.classList.remove('drag'));
      zone.addEventListener('drop', (e) => {
        e.preventDefault();
        zone.classList.remove('drag');
        const input = $(inputId);
        if (e.dataTransfer.files.length) {
          input.files = e.dataTransfer.files;
          input.dispatchEvent(new Event('change'));
        }
      });
    });
  }

  /* ---------------- 员工 ---------------- */

  let empKeyword = '';

  // 姓名/部门的全拼与首字母缓存，避免每次按键重复转换
  const pyCache = new Map();
  function empPinyin(e) {
    const key = `${e.id}|${e.name}|${e.dept}`;
    let py = pyCache.get(key);
    if (py) return py;
    let full = '', initial = '';
    const text = `${e.name || ''}${e.dept || ''}`;
    if (window.pinyinPro && text) {
      try {
        const clean = (arr) => arr.join('').replace(/[\s,]/g, '').toLowerCase();
        full = clean(pinyinPro.pinyin(text, { toneType: 'none', type: 'array' }));
        initial = clean(pinyinPro.pinyin(text, { pattern: 'first', toneType: 'none', type: 'array' }));
      } catch (_) { /* 拼音库异常时退化为普通字段匹配 */ }
    }
    py = { full, initial };
    pyCache.set(key, py);
    return py;
  }

  function matchEmployee(e, terms) {
    if (!terms.length) return true;
    const py = empPinyin(e);
    const hay = [e.name, e.empNo, e.dept, e.note, py.full, py.initial]
      .map((v) => String(v || '').toLowerCase()).join(' ');
    return terms.every((t) => hay.includes(t)); // 空格分隔的多个关键词需同时命中
  }

  function renderEmployees() {
    const s = S();
    $('emp-count').textContent = s.employees.length;
    const terms = empKeyword.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const list = s.employees.filter((e) => matchEmployee(e, terms));
    const wonIds = new Set(s.winners.map((w) => w.empId));
    const tbody = $('emp-tbody');
    if (!list.length) {
      tbody.innerHTML = `<tr class="empty-row"><td colspan="6">${s.employees.length ? '没有匹配的员工' : '暂无数据，请先导入员工名单'}</td></tr>`;
      return;
    }
    tbody.innerHTML = list.slice(0, 500).map((e) => {
      const inactive = e.active === false;
      return `
      <tr data-id="${e.id}"${inactive ? ' class="row-inactive"' : ''}>
        <td class="muted" title="${esc(e.empNo)}">${esc(e.empNo) || '—'}</td>
        <td title="${esc(e.name)}"><b>${esc(e.name)}</b></td>
        <td title="${esc(e.dept)}">${esc(e.dept) || '—'}</td>
        <td>${wonIds.has(e.id) ? '<span class="tag-won">已中奖</span>' : '<span class="tag-idle">未中奖</span>'}</td>
        <td><button class="elig-toggle ${inactive ? 'off' : 'on'}" data-act="toggle-elig"
          title="${inactive ? '点击恢复为参与抽奖' : '点击设为不参与（领导/工作人员等）'}">
          ${inactive ? '不参与' : '参与中'}
        </button></td>
        <td><button class="row-del" data-act="del">删除</button></td>
      </tr>`;
    }).join('') +
      (list.length > 500 ? `<tr><td colspan="6" class="muted" style="text-align:center">仅显示前 500 条，可搜索筛选</td></tr>` : '');
  }

  function bindEmployees() {
    $('emp-search').addEventListener('input', (e) => { empKeyword = e.target.value; renderEmployees(); });

    // 表格按钮用事件委托：列表每次重渲染也不丢点击
    $('emp-tbody').addEventListener('click', async (ev) => {
      const tr = ev.target.closest('tr[data-id]');
      if (!tr) return;
      const emp = S().employees.find((x) => x.id === tr.dataset.id);
      if (!emp) return;

      if (ev.target.closest('button[data-act="toggle-elig"]')) {
        const toActive = emp.active === false;
        Store.setEmployeeActive(emp.id, toActive); // 订阅会自动重渲染
        UI.toast(
          toActive ? `已恢复「${emp.name}」参与抽奖` : `已将「${emp.name}」设为不参与，不会进入任何奖池`,
          'success'
        );
        return;
      }

      if (ev.target.closest('button[data-act="del"]')) {
        if (await UI.confirm({ title: '删除员工', text: `确定删除「${emp.name}」吗？`, danger: true })) {
          Store.deleteEmployee(emp.id);
          renderAll();
        }
      }
    });

    $('form-employee').addEventListener('submit', (e) => {
      e.preventDefault();
      const f = e.target;
      const name = f.name.value.trim();
      if (!name) return;
      Store.upsertEmployee({
        empNo: f.empNo.value.trim(),
        name,
        dept: f.dept.value.trim(),
        active: f.active.value !== '0'
      });
      f.reset();
      UI.toast('已添加', 'success');
      renderAll();
    });
    $('btn-emp-clear').addEventListener('click', async () => {
      if (!S().employees.length) return;
      if (await UI.confirm({ title: '清空员工名单', text: '将删除全部员工，此操作不可恢复（中奖记录保留）。确定继续？', danger: true })) {
        S().employees.length = 0;
        Store.save();
        renderAll();
      }
    });
  }

  /* ---------------- 奖品 ---------------- */

  function prizeImageHtml(p) {
    if (p.image) {
      return `<div class="pa-img"><img src="${esc(p.image)}" alt="" onerror="this.style.display='none';this.parentNode.classList.add('noimg')"></div>`;
    }
    return `<div class="pa-img noimg">
      <svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="8" width="18" height="13" rx="2"/><path d="M12 8v13M3 12h18M12 8S9.5 3 7 4.5 8.5 8 12 8Zm0 0s2.5-5 5-3.5S15.5 8 12 8Z"/></svg>
    </div>`;
  }

  function renderPrizes() {
    const s = S();
    $('prize-count').textContent = s.prizes.length;
    const box = $('prize-cards');
    if (!s.prizes.length) {
      box.innerHTML = `<div class="empty-row" style="color:var(--muted-2)">暂无奖品，请导入或手动添加</div>`;
      return;
    }
    box.innerHTML = s.prizes.map((p) => {
      const won = Store.prizeWonCount(p.id);
      return `
      <div class="pa-card" data-id="${p.id}">
        ${prizeImageHtml(p)}
        <div class="pa-info">
          <div class="pa-level">${esc(p.level)}</div>
          <div class="pa-name">${esc(p.name)}</div>
          <div class="pa-meta">
            数量 ${p.qty} ｜ 已中 ${won} ｜ 每轮 ${p.perRound} 人<br>
            权重 ${p.weight}${p.desc ? ' ｜ ' + esc(p.desc) : ''}
          </div>
          <div class="pa-actions"><button class="row-del" data-act="del">删除</button></div>
        </div>
      </div>`;
    }).join('');

    box.querySelectorAll('button[data-act="del"]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.closest('.pa-card').dataset.id;
        const p = s.prizes.find((x) => x.id === id);
        if (await UI.confirm({ title: '删除奖品', text: `确定删除「${p ? p.name : ''}」吗？历史中奖记录仍会保留。`, danger: true })) {
          Store.deletePrize(id);
          renderAll();
        }
      });
    });
  }

  function bindPrizes() {
    $('form-prize').addEventListener('submit', (e) => {
      e.preventDefault();
      const f = e.target;
      Store.addPrize({
        level: f.level.value.trim(),
        name: f.name.value.trim(),
        qty: parseInt(f.qty.value, 10) || 1,
        perRound: parseInt(f.perRound.value, 10) || 1,
        weight: parseFloat(f.weight.value) || 1,
        image: f.image.value.trim(),
        desc: f.desc.value.trim()
      });
      f.reset();
      f.qty.value = 1; f.perRound.value = 1; f.weight.value = 1;
      UI.toast('已添加奖品', 'success');
      renderAll();
    });
  }

  /* ---------------- 设置 ---------------- */

  function renderSettings() {
    const s = S();
    $('set-title').value = s.title;
    $('set-mode').value = s.mode;
    $('set-exclude').checked = !!s.excludeWon;
    $('set-sound').checked = !!s.sound;
    const sum = $('backup-summary');
    if (sum) {
      sum.textContent = `当前数据：员工 ${s.employees.length} 人 · 奖品 ${s.prizes.length} 项 · 中奖记录 ${s.winners.length} 条`;
    }
  }

  // 清空中奖记录、重新开始（设置页与中奖记录页共用）
  async function resetWinnersWithConfirm() {
    if (!S().winners.length) { UI.toast('当前没有中奖记录'); return; }
    const ok = await UI.confirm({
      title: '重新开始抽奖？',
      text: '将清空全部中奖记录、轮次归零，所有人恢复抽奖资格；员工名单、奖品和「不参与」设置保留。建议先导出中奖 Excel 留档，此操作不可撤销。',
      danger: true,
      okText: '清空并重新开始'
    });
    if (!ok) return;
    Store.resetWinners();
    renderAll();
    UI.toast('已清空记录，可以重新抽奖', 'success');
  }

  function bindSettings() {
    let t;
    $('set-title').addEventListener('input', (e) => {
      clearTimeout(t);
      const v = e.target.value;
      t = setTimeout(() => Store.updateSettings({ title: v }), 200);
    });
    $('set-mode').addEventListener('change', (e) => Store.updateSettings({ mode: e.target.value }));
    $('set-exclude').addEventListener('change', (e) => Store.updateSettings({ excludeWon: e.target.checked }));
    $('set-sound').addEventListener('change', (e) => {
      Store.updateSettings({ sound: e.target.checked });
      if (window.Sound) { Sound.setMuted(!e.target.checked); if (e.target.checked) Sound.ensure(); }
    });

    $('btn-undo-round').addEventListener('click', async () => {
      if (!S().winners.length) { UI.toast('没有可撤销的记录'); return; }
      if (await UI.confirm({ title: '撤销上一轮', text: '将删除最后一轮的全部中奖记录，这些人重新回到奖池。' })) {
        const n = Store.undoLastRound();
        UI.toast(`已撤销 ${n} 条记录`, 'success');
        renderAll();
      }
    });

    $('btn-reset-winners').addEventListener('click', resetWinnersWithConfirm);

    $('btn-restore-demo').addEventListener('click', async () => {
      if (await UI.confirm({ title: '恢复示例数据', text: '将用内置示例名单、奖品覆盖当前全部数据（含中奖记录）。确定继续？', danger: true, okText: '覆盖恢复' })) {
        Store.resetAll();
        renderAll();
        UI.toast('已恢复为内置示例数据', 'success');
      }
    });

    $('btn-backup-export').addEventListener('click', () => {
      try {
        Store.exportBackup();
        UI.toast('备份文件已导出，请妥善保存', 'success');
      } catch (e) {
        UI.toast('导出失败：' + e.message, 'error');
      }
    });

    const fileBackup = $('file-backup');
    $('btn-backup-import').addEventListener('click', () => fileBackup.click());
    fileBackup.addEventListener('change', () => {
      const file = fileBackup.files && fileBackup.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async () => {
        const text = String(reader.result || '');
        let preview;
        try {
          preview = Store.parseBackup(text);
        } catch (e) {
          UI.toast(e.message, 'error');
          fileBackup.value = '';
          return;
        }
        const ok = await UI.confirm({
          title: '恢复备份将覆盖当前数据',
          text: `备份包含员工 ${preview.employees.length} 人、奖品 ${preview.prizes.length} 项、中奖记录 ${preview.winners.length} 条。当前全部数据会被替换，建议先导出当前备份。确定恢复？`,
          danger: true,
          okText: '覆盖恢复'
        });
        if (!ok) { fileBackup.value = ''; return; }
        try {
          const r = Store.importBackupText(text);
          renderAll();
          UI.toast(r.saved ? '备份已恢复' : '备份已载入，但浏览器持久化失败，请立即导出备份留档', r.saved ? 'success' : 'error');
        } catch (e) {
          UI.toast(e.message, 'error');
        } finally {
          fileBackup.value = '';
        }
      };
      reader.onerror = () => {
        UI.toast('读取文件失败，请重试', 'error');
        fileBackup.value = '';
      };
      reader.readAsText(file);
    });
  }

  /* ---------------- 中奖记录 ---------------- */

  function renderWinners() {
    const s = S();
    $('winner-count').textContent = s.winners.length;
    const tbody = $('winner-tbody');
    if (!s.winners.length) {
      tbody.innerHTML = `<tr class="empty-row"><td colspan="7">还没有中奖记录</td></tr>`;
      return;
    }
    const list = s.winners.slice().sort((a, b) => b.round - a.round || b.time.localeCompare(a.time));
    tbody.innerHTML = list.map((w) => `
      <tr>
        <td class="muted">第 ${w.round} 轮</td>
        <td><b style="color:var(--gold)">${esc(w.level)}</b></td>
        <td title="${esc(w.prizeName)}">${esc(w.prizeName)}</td>
        <td title="${esc(w.empName)}"><b>${esc(w.empName)}</b></td>
        <td class="muted">${esc(w.empNo) || '—'}</td>
        <td title="${esc(w.dept)}">${esc(w.dept) || '—'}</td>
        <td class="muted">${esc(w.time)}</td>
      </tr>`).join('');
  }

  function bindRecords() {
    $('btn-export').addEventListener('click', () => {
      try {
        Store.exportWinners();
        UI.toast('中奖名单已导出', 'success');
      } catch (e) {
        UI.toast(e.message, 'error');
      }
    });
    const restartBtn = $('btn-restart');
    if (restartBtn) restartBtn.addEventListener('click', resetWinnersWithConfirm);
  }

  /* ---------------- 中奖安排（指定中奖人） ---------------- */

  function renderSecret() {
    const s = S();
    const f = s.fixed || {};
    const pSel = $('secret-prize');
    const eSel = $('secret-person');

    pSel.innerHTML = s.prizes.length
      ? s.prizes.map((p) => `<option value="${p.id}">${esc(p.level)} · ${esc(p.name)}</option>`).join('')
      : '<option value="">请先添加奖品</option>';

    eSel.innerHTML = s.employees.length
      ? s.employees.map((e) => `<option value="${e.id}">${esc(e.name)}${e.dept ? '（' + esc(e.dept) + '）' : ''}</option>`).join('')
      : '<option value="">请先导入员工</option>';

    const prize = Store.resolveFixedPrize();
    const emp = Store.resolveFixedEmployee();
    if (prize) pSel.value = prize.id;
    if (emp) eSel.value = emp.id;
    $('secret-reserve').checked = !!f.reserve;

    const status = $('secret-status');
    if (!f.empId) {
      status.className = 'secret-status';
      status.textContent = '尚未设置指定中奖人。';
      return;
    }
    const lines = [];
    let cls = 'ok';
    if (prize && emp) {
      lines.push(`当前安排：「${prize.level} · ${prize.name}」由「${emp.name}」中奖。`);
      if (f.reserve) lines.push('已开启提前锁定：该员工在前面其他奖项轮次不会进入随机池。');
      if (Store.employeeWon(emp.id)) {
        lines.push(`注意：${emp.name} 已有中奖记录，若未开启「允许重复中奖」，该安排在现场不会生效。`);
        cls = 'warn';
      }
      const won = Store.prizeWonCount(prize.id);
      if (won >= prize.qty) {
        lines.push(`注意：${prize.level} 已抽完，该安排无法再执行。`);
        cls = 'warn';
      }
    } else {
      cls = 'warn';
      if (!prize) lines.push('原目标奖项已不存在，请重新选择。');
      if (!emp) lines.push('原指定员工已不在名单中，请重新选择。');
    }
    status.className = 'secret-status ' + cls;
    status.innerHTML = lines.map(esc).join('<br>');
  }

  function bindSecret() {
    $('btn-secret-save').addEventListener('click', () => {
      const prizeId = $('secret-prize').value;
      const empId = $('secret-person').value;
      const reserve = $('secret-reserve').checked;
      if (!prizeId || !empId) { UI.toast('请选择奖项和员工', 'error'); return; }
      const p = S().prizes.find((x) => x.id === prizeId);
      const e = S().employees.find((x) => x.id === empId);
      Store.saveFixed({
        prizeId,
        level: p ? p.level : '',
        empId,
        empName: e ? e.name : '',
        reserve
      });
      UI.toast('中奖安排已保存（仅保存在本机）', 'success');
      renderSecret();
    });
    $('btn-secret-clear').addEventListener('click', async () => {
      if (await UI.confirm({ title: '清除安排', text: '确定清除指定中奖人设置吗？' })) {
        Store.saveFixed({ prizeId: '', level: '', empId: '', empName: '', reserve: false });
        renderSecret();
        UI.toast('已清除');
      }
    });
  }

  /* ---------------- 启动 ---------------- */

  let bound = false;
  function renderAll() {
    renderOverview();
    renderEmployees();
    renderPrizes();
    renderSettings();
    renderWinners();
    renderSecret();
  }

  function activate() {
    renderAll();
  }

  document.addEventListener('DOMContentLoaded', () => {
    if (bound) return;
    bound = true;
    bindNav();
    bindImport();
    bindEmployees();
    bindPrizes();
    bindSettings();
    bindRecords();
    bindSecret();
    Store.subscribe(() => {
      if (!$('admin-view').hidden) renderAll();
    });
  });

  window.Admin = { activate, renderAll };
})();
