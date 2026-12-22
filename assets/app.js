/* ============================================================
 * app.js — 抽奖大屏
 * ============================================================ */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const S = () => Store.state;

  function esc(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  let currentPrizeId = null;
  let drawPrizeId = null;
  let phase = 'idle'; // idle | spinning | locking
  let spinTimer = null;
  let lockTimers = [];
  let slotEls = [];
  let lockedFlags = [];
  let spinPool = [];
  let lastTickAt = 0;

  /* ---------------- 渲染 ---------------- */

  function currentPrize() {
    return S().prizes.find((p) => p.id === currentPrizeId) || null;
  }

  function renderTitle() {
    $('stage-title').textContent = S().title || '年会抽奖';
    document.title = S().title || '年会抽奖系统';
  }

  function renderRail() {
    const rail = $('prize-rail');
    const prizes = S().prizes;
    if (!prizes.length) { rail.innerHTML = ''; return; }

    if (!currentPrizeId || !prizes.some((p) => p.id === currentPrizeId)) {
      const first = prizes.find((p) => Store.prizeWonCount(p.id) < p.qty) || prizes[0];
      currentPrizeId = first.id;
    }

    rail.innerHTML = prizes.map((p) => {
      const won = Store.prizeWonCount(p.id);
      const done = won >= p.qty;
      const active = p.id === currentPrizeId;
      return `
        <button class="prize-chip ${active ? 'active' : ''} ${done ? 'done' : ''}" data-id="${esc(p.id)}">
          <span class="chip-dot"></span>
          <span>${esc(p.level)}</span>
          <span class="chip-left">${won}/${p.qty}</span>
        </button>`;
    }).join('');

    rail.classList.toggle('is-bag', S().mode === 'bag');
    rail.querySelectorAll('.prize-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (phase !== 'idle' || S().mode === 'bag') return;
        currentPrizeId = btn.dataset.id;
        renderAll();
      });
    });
  }

  function setPrizeImage(imgEl, fallbackEl, src) {
    if (src) {
      imgEl.src = src;
      imgEl.parentElement.classList.remove('is-fallback');
      imgEl.onerror = () => imgEl.parentElement.classList.add('is-fallback');
    } else {
      imgEl.removeAttribute('src');
      imgEl.parentElement.classList.add('is-fallback');
    }
  }

  function renderShowcase() {
    const img = $('draw-prize-img');
    if (S().mode === 'bag') {
      const totalRemain = S().prizes.reduce(
        (sum, x) => sum + Math.max(0, x.qty - Store.prizeWonCount(x.id)), 0);
      $('draw-prize-level').textContent = '随机福袋';
      $('draw-prize-name').textContent = '福袋抽奖模式';
      $('draw-prize-desc').textContent = '每次按奖品权重与剩余数量，随机开出奖项和幸运儿';
      $('draw-prize-remain').innerHTML = `奖池剩余 <b>${totalRemain}</b> 份礼品`;
      setPrizeImage(img, null, '');
      return;
    }
    const p = currentPrize();
    if (!p) {
      $('draw-prize-level').textContent = '暂无奖项';
      $('draw-prize-name').textContent = '请先在控制台导入奖品';
      $('draw-prize-desc').textContent = '';
      $('draw-prize-remain').textContent = '';
      setPrizeImage(img, null, '');
      return;
    }
    const won = Store.prizeWonCount(p.id);
    const remaining = Math.max(0, p.qty - won);
    const poolCount = Store.candidatePool(p.id).length;

    $('draw-prize-level').textContent = p.level;
    $('draw-prize-name').textContent = p.name;
    $('draw-prize-desc').textContent = p.desc || '';
    $('draw-prize-remain').innerHTML = remaining <= 0
      ? `本奖项 <b>${p.qty}</b> 份已全部抽出`
      : `剩余 <b>${remaining}</b> 份 · 本轮 <b>${Math.min(p.perRound || 1, remaining, Math.max(poolCount, 1))}</b> 人 · 可参与 <b>${poolCount}</b> 人`;
    setPrizeImage(img, null, p.image);
  }

  function renderButton() {
    const btn = $('btn-draw');
    const label = $('draw-btn-label');
    const p = currentPrize();
    btn.disabled = false;

    if (phase === 'spinning') {
      btn.classList.add('stop');
      label.textContent = '停 止';
      return;
    }
    if (phase === 'locking') {
      btn.classList.remove('stop');
      label.textContent = '揭晓中…';
      btn.disabled = true;
      return;
    }
    btn.classList.remove('stop');
    if (S().mode === 'bag') {
      const has = S().prizes.some((x) => Store.prizeWonCount(x.id) < x.qty);
      label.textContent = has ? '开始抽奖' : '已抽完';
      btn.disabled = !has;
      return;
    }
    if (!p) { label.textContent = '开始抽奖'; btn.disabled = true; return; }
    const remaining = p.qty - Store.prizeWonCount(p.id);
    if (remaining <= 0) { label.textContent = '已抽完'; btn.disabled = true; return; }
    if (!S().employees.length) { label.textContent = '开始抽奖'; return; }
    label.textContent = '开始抽奖';
  }

  // 全部抽完时，在底部提示如何重新开始（危险操作仍放在控制台，避免现场误触）
  function updateDrawHint() {
    const hint = $('draw-hint');
    if (!hint) return;
    const fullyDrawn = S().prizes.length > 0 &&
      S().prizes.every((x) => Store.prizeWonCount(x.id) >= x.qty);
    if (phase === 'idle' && S().winners.length > 0 && fullyDrawn) {
      hint.textContent = '全部奖项已抽完，可在控制台「中奖记录」重新开始';
    } else {
      hint.textContent = '';
    }
  }

  function renderDrawer() {
    const box = $('winner-drawer-list');
    const winners = S().winners;
    if (!winners.length) {
      box.innerHTML = '<div class="drawer-empty">还没有中奖记录</div>';
      return;
    }
    const rounds = {};
    winners.forEach((w) => { (rounds[w.round] = rounds[w.round] || []).push(w); });
    const nums = Object.keys(rounds).map(Number).sort((a, b) => b - a);
    box.innerHTML = nums.map((r) => {
      const list = rounds[r];
      const first = list[0];
      return `
        <div class="drawer-round">
          <div class="drawer-round-title">第 ${r} 轮 · ${esc(first.level)} · ${esc(first.prizeName)}</div>
          ${list.map((w) => `
            <div class="drawer-person">
              <span>${esc(w.empName)}</span>
              <span class="dp-dept">${esc(w.dept || w.empNo || '')}</span>
            </div>`).join('')}
        </div>`;
    }).join('');
  }

  function renderAll() {
    renderTitle();
    renderRail();
    renderShowcase();
    renderButton();
    updateDrawHint();
    renderDrawer();
  }

  /* ---------------- 抽奖过程 ---------------- */

  function randomEmployee() {
    // 滚动画面只出现本轮真正有资格的人（排除不参与、已中奖、为其他奖项锁定的人）
    const emps = spinPool.length ? spinPool : S().employees;
    return emps[(Math.random() * emps.length) | 0];
  }

  // 按本轮人数挑列数，尽量排成整齐的方阵（如 10 人 = 5×2，8 人 = 4×2）
  function columnCount(n) {
    if (n <= 6) return n;
    const rows = n <= 12 ? 2 : n <= 20 ? 3 : 4;
    return Math.ceil(n / rows);
  }

  function buildSlots(n) {
    const grid = $('slots-grid');
    $('stage-placeholder').style.display = 'none';
    grid.innerHTML = '';
    grid.style.gridTemplateColumns = `repeat(${columnCount(n)}, minmax(0, 1fr))`;
    slotEls = [];
    lockedFlags = [];
    for (let i = 0; i < n; i++) {
      const el = document.createElement('div');
      el.className = 'slot rolling';
      el.innerHTML = `<div class="slot-name">···</div><div class="slot-dept"></div>`;
      grid.appendChild(el);
      slotEls.push(el);
      lockedFlags.push(false);
    }
  }

  function clearTimers() {
    clearInterval(spinTimer);
    lockTimers.forEach(clearTimeout);
    lockTimers = [];
    spinTimer = null;
  }

  function startDraw() {
    if (phase !== 'idle') return;
    Sound.ensure();

    if (!S().employees.length) {
      $('empty-modal').classList.add('show');
      return;
    }
    const p = S().mode === 'bag' ? Store.pickBagPrize() : currentPrize();
    if (!p) {
      UI.toast(S().mode === 'bag' ? '奖池已空，请先配置奖品' : '请先选择奖项', 'error');
      return;
    }
    drawPrizeId = p.id;

    const remaining = p.qty - Store.prizeWonCount(p.id);
    if (remaining <= 0) { UI.toast('该奖项已抽完', 'error'); renderAll(); return; }

    spinPool = Store.candidatePool(p.id);
    const poolSize = spinPool.length;
    if (poolSize <= 0) { UI.toast('可参与人员不足，可能都已中奖', 'error'); return; }

    const n = Math.max(1, Math.min(p.perRound || 1, remaining, poolSize));
    clearTimers();
    buildSlots(n);
    phase = 'spinning';
    renderButton();
    Sound.start();

    spinTimer = setInterval(() => {
      for (let i = 0; i < slotEls.length; i++) {
        if (lockedFlags[i]) continue;
        const e = randomEmployee();
        slotEls[i].querySelector('.slot-name').textContent = e.name;
        slotEls[i].querySelector('.slot-dept').textContent = e.dept || '';
      }
      const now = performance.now();
      if (now - lastTickAt > 80) {
        lastTickAt = now;
        Sound.tick(0.6 + Math.random() * 0.4);
      }
    }, 85);
  }

  function stopDraw() {
    if (phase !== 'spinning') return;
    const p = S().prizes.find((x) => x.id === drawPrizeId) || currentPrize();
    const n = slotEls.length;

    const result = Store.drawRound(p.id, n);
    if (!result.ok) {
      clearTimers();
      phase = 'idle';
      $('slots-grid').innerHTML = '';
      $('stage-placeholder').style.display = '';
      renderAll();
      UI.toast(result.error, 'error');
      return;
    }

    if (spinTimer) { clearInterval(spinTimer); spinTimer = null; }
    phase = 'locking';
    renderButton();

    const winners = result.winners;
    // 人越多，单个槽位减速时间越短，错峰定格保持悬念但不拖沓
    const stagger = n <= 4 ? 300 : n <= 8 ? 220 : n <= 12 ? 150 : 100;
    const base = n === 1 ? 1200 : 750;
    let lockedCount = 0;

    winners.forEach((w, i) => {
      const duration = base + i * stagger;
      decelerateSlot(i, w, duration, () => {
        lockedCount += 1;
        if (lockedCount === winners.length) {
          const t = setTimeout(() => reveal(winners, p, result.warning), 520);
          lockTimers.push(t);
        }
      });
    });
  }

  /**
   * 单个名字槽位减速滚动，最后自然落到本轮结果上。
   * 随机中奖与指定中奖走完全相同的减速、停留、定格节奏，画面上无法区分。
   */
  function decelerateSlot(i, winner, duration, onLock) {
    const el = slotEls[i];
    if (!el) { onLock && onLock(); return; }
    const nameEl = el.querySelector('.slot-name');
    const deptEl = el.querySelector('.slot-dept');
    const startTime = performance.now();
    const FINAL_HOLD = 240;
    let finished = false;

    const showWinner = () => {
      nameEl.textContent = winner.empName;
      deptEl.textContent = winner.dept || winner.empNo || '';
    };

    const lock = () => {
      if (finished || lockedFlags[i]) return;
      finished = true;
      lockedFlags[i] = true;
      el.classList.remove('rolling');
      showWinner();
      el.classList.add('locked');
      Sound.lock();
      onLock && onLock();
    };

    const step = () => {
      if (finished) return;
      const elapsed = performance.now() - startTime;

      if (elapsed >= duration) { lock(); return; }

      if (elapsed >= duration - FINAL_HOLD) {
        // 最后一小段先落到最终名字，再上金光定格，避免“随机名突然换人”
        showWinner();
        const t = setTimeout(lock, Math.max(70, duration - elapsed));
        lockTimers.push(t);
        return;
      }

      const e = randomEmployee();
      nameEl.textContent = e.name;
      deptEl.textContent = e.dept || '';

      const now = performance.now();
      if (now - lastTickAt > 90) {
        lastTickAt = now;
        const progress = elapsed / duration;
        Sound.tick(0.35 + progress * 0.5);
      }

      // 间隔随时间二次增大，形成减速感
      const progress = elapsed / duration;
      const delay = 70 + progress * progress * 210;
      const t = setTimeout(step, delay);
      lockTimers.push(t);
    };

    step();
  }

  function reveal(winners, prize, warning) {
    phase = 'idle';
    renderAll();
    if (warning) UI.toast(warning, 'error');

    $('wm-prize-level').textContent = prize.level;
    $('wm-prize-name').textContent = prize.name;
    const img = $('wm-prize-img');
    if (prize.image) {
      img.src = prize.image;
      img.style.display = '';
      img.onerror = () => { img.style.display = 'none'; };
    } else {
      img.style.display = 'none';
    }
    $('wm-names').innerHTML = winners.map((w, i) => `
      <div class="wm-name-card" style="animation-delay:${i * 70}ms">
        <div class="n">${esc(w.empName)}</div>
        <div class="d">${esc(w.dept || w.empNo || '')}</div>
      </div>`).join('');
    $('winner-modal').classList.add('show');
    FX.cannons();
    Sound.fanfare();
  }

  function closeModal() {
    $('winner-modal').classList.remove('show');
    // 按奖项模式下，当前奖项抽完自动切到下一个未完成奖项
    const p = currentPrize();
    if (S().mode !== 'bag' && p && Store.prizeWonCount(p.id) >= p.qty) {
      const next = S().prizes.find((x) => Store.prizeWonCount(x.id) < x.qty);
      if (next) currentPrizeId = next.id;
      $('slots-grid').innerHTML = '';
      $('stage-placeholder').style.display = '';
    }
    renderAll();
  }

  /* ---------------- 事件 ---------------- */

  function bindEvents() {
    $('btn-draw').addEventListener('click', () => {
      if (phase === 'spinning') stopDraw();
      else if (phase === 'idle') startDraw();
    });

    $('wm-close').addEventListener('click', closeModal);
    $('winner-modal').addEventListener('click', (e) => {
      if (e.target.id === 'winner-modal') closeModal();
    });

    $('btn-winners').addEventListener('click', () => {
      $('winner-drawer').classList.add('open');
      renderDrawer();
    });
    $('btn-drawer-close').addEventListener('click', () => {
      $('winner-drawer').classList.remove('open');
    });

    $('btn-fs').addEventListener('click', toggleFullscreen);

    $('btn-sound').addEventListener('click', () => {
      const next = !S().sound;
      Store.updateSettings({ sound: next });
      Sound.setMuted(!next);
      renderSoundIcon();
      if (next) { Sound.ensure(); Sound.tick(0.8); }
    });

    $('btn-admin').addEventListener('click', () => { location.hash = '#/admin'; });
    $('empty-admin').addEventListener('click', () => {
      $('empty-modal').classList.remove('show');
      location.hash = '#/admin';
    });
    $('empty-demo').addEventListener('click', () => {
      Store.resetAll();
      currentPrizeId = null;
      $('empty-modal').classList.remove('show');
      renderAll();
      UI.toast('已载入示例名单与奖品', 'success');
    });

    document.addEventListener('keydown', (e) => {
      // 控制台快捷入口：Ctrl/Command + Shift + A
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'A' || e.key === 'a')) {
        e.preventDefault();
        location.hash = document.getElementById('admin-view').hidden ? '#/admin' : '';
        return;
      }
      if (!document.getElementById('admin-view').hidden) return;
      if (e.code === 'Space') {
        if ($('winner-modal').classList.contains('show')) {
          e.preventDefault();
          closeModal();
          return;
        }
        const tag = (document.activeElement && document.activeElement.tagName) || '';
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
        if (tag === 'BUTTON') return; // 原生 click 已处理
        e.preventDefault();
        if (phase === 'spinning') stopDraw();
        else startDraw();
      }
      if (e.key === 'Escape') {
        $('winner-drawer').classList.remove('open');
        if ($('winner-modal').classList.contains('show')) closeModal();
      }
    });

    Store.subscribe(() => {
      if (document.getElementById('stage-view') && !document.getElementById('stage-view').hidden) {
        renderAll();
      }
    });
  }

  function renderSoundIcon() {
    const on = S().sound;
    $('btn-sound').classList.toggle('active', on);
    $('btn-sound').innerHTML = on
      ? `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`
      : `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>`;
  }

  function toggleFullscreen() {
    try {
      if (!document.fullscreenElement) {
        const p = document.documentElement.requestFullscreen && document.documentElement.requestFullscreen();
        if (p && p.catch) p.catch(() => {});
      } else if (document.exitFullscreen) {
        const p = document.exitFullscreen();
        if (p && p.catch) p.catch(() => {});
      }
    } catch (_) { /* 某些内嵌浏览器不支持全屏，忽略 */ }
  }

  /* ---------------- 路由 ---------------- */

  function applyRoute() {
    const admin = location.hash.includes('admin');
    $('admin-view').hidden = !admin;
    $('stage-view').hidden = admin;
    document.body.dataset.view = admin ? 'admin' : 'stage';
    if (admin && window.Admin) window.Admin.activate();
    if (!admin) {
      // 从控制台返回时若处于空闲，清掉上一轮槽位（可能已在控制台被撤销/重置），避免展示作废结果
      if (phase === 'idle') {
        $('slots-grid').innerHTML = '';
        $('stage-placeholder').style.display = '';
      }
      renderAll();
    }
  }

  window.addEventListener('hashchange', applyRoute);

  /* ---------------- 启动 ---------------- */

  function init() {
    Sound.setMuted(!S().sound);
    renderSoundIcon();
    bindEvents();
    renderAll();
    applyRoute();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
