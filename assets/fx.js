/* ============================================================
 * fx.js — 彩带粒子 / 合成音效 / 通用 UI 组件
 * 全局对象：FX、Sound、UI
 * ============================================================ */
(function () {
  'use strict';

  /* ---------------- Toast ---------------- */
  const UI = {
    toast(msg, type) {
      let wrap = document.getElementById('global-toast-wrap');
      if (!wrap) {
        wrap = document.createElement('div');
        wrap.id = 'global-toast-wrap';
        wrap.className = 'toast-wrap';
        document.body.appendChild(wrap);
      }
      const el = document.createElement('div');
      el.className = 'toast' + (type ? ' ' + type : '');
      el.textContent = msg;
      wrap.appendChild(el);
      setTimeout(() => {
        el.style.transition = 'opacity .3s, transform .3s';
        el.style.opacity = '0';
        el.style.transform = 'translateY(-8px)';
        setTimeout(() => el.remove(), 320);
      }, 2600);
    },

    confirm(opts) {
      const o = typeof opts === 'string' ? { text: opts } : opts;
      return new Promise((resolve) => {
        const mask = document.createElement('div');
        mask.className = 'modal-mask show';
        mask.innerHTML = `
          <div class="confirm-modal">
            <div class="cm-title">${o.title || '请确认'}</div>
            <div class="cm-text">${o.text || ''}</div>
            <div class="cm-actions">
              <button class="ghost-btn" data-act="cancel">${o.cancelText || '取消'}</button>
              <button class="${o.danger ? 'danger-btn' : 'gold-btn'}" data-act="ok">${o.okText || '确定'}</button>
            </div>
          </div>`;
        document.body.appendChild(mask);
        const close = (v) => { mask.remove(); resolve(v); };
        mask.addEventListener('click', (e) => {
          if (e.target === mask) close(false);
          const btn = e.target.closest('button[data-act]');
          if (btn) close(btn.dataset.act === 'ok');
        });
      });
    }
  };
  window.UI = UI;

  /* ---------------- 彩带 ---------------- */
  const FX = (function () {
    let canvas, ctx, particles = [], raf = null, dpr = 1;
    const COLORS = ['#f6dc96', '#e8c372', '#e5484d', '#ffffff', '#8b7bff', '#ff9b6b'];

    function init() {
      canvas = document.getElementById('confetti-canvas');
      if (!canvas) return;
      ctx = canvas.getContext('2d');
      const resize = () => {
        dpr = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = window.innerWidth * dpr;
        canvas.height = window.innerHeight * dpr;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      };
      resize();
      window.addEventListener('resize', resize);
    }

    function burst(x, y, count, spread) {
      if (!ctx) init();
      count = count || 120;
      spread = spread || 1;
      for (let i = 0; i < count; i++) {
        const angle = Math.random() * Math.PI * 2;
        const speed = (4 + Math.random() * 9) * spread;
        particles.push({
          x, y,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 4,
          w: 6 + Math.random() * 8,
          h: 8 + Math.random() * 10,
          color: COLORS[(Math.random() * COLORS.length) | 0],
          rot: Math.random() * Math.PI,
          vr: (Math.random() - 0.5) * 0.3,
          life: 1,
          decay: 0.004 + Math.random() * 0.008,
          shape: Math.random() > 0.4 ? 'rect' : 'circle'
        });
      }
      if (!raf) loop();
    }

    function cannons() {
      const w = window.innerWidth, h = window.innerHeight;
      burst(w * 0.12, h * 0.75, 90, 1.1);
      burst(w * 0.88, h * 0.75, 90, 1.1);
      setTimeout(() => burst(w * 0.5, h * 0.35, 140, 1.3), 220);
    }

    function loop() {
      raf = requestAnimationFrame(loop);
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
      particles = particles.filter((p) => p.life > 0 && p.y < window.innerHeight + 40);
      for (const p of particles) {
        p.vy += 0.18;
        p.vx *= 0.992;
        p.x += p.vx;
        p.y += p.vy;
        p.rot += p.vr;
        p.life -= p.decay;
        ctx.save();
        ctx.globalAlpha = Math.max(0, p.life);
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        if (p.shape === 'rect') ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * 0.62);
        else { ctx.beginPath(); ctx.arc(0, 0, p.w / 2, 0, Math.PI * 2); ctx.fill(); }
        ctx.restore();
      }
      if (!particles.length) {
        cancelAnimationFrame(raf);
        raf = null;
        ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
      }
    }

    return { burst, cannons };
  })();
  window.FX = FX;

  /* ---------------- 音效（WebAudio 合成） ---------------- */
  const Sound = (function () {
    let ac = null;
    let muted = false;

    function ensure() {
      if (!ac) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (AC) ac = new AC();
      }
      if (ac && ac.state === 'suspended') ac.resume();
      return ac;
    }

    function setMuted(m) { muted = m; }
    function isMuted() { return muted; }

    function tone(freq, start, dur, type, vol) {
      const ctx = ensure();
      if (!ctx || muted) return;
      const t0 = ctx.currentTime + start;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type || 'sine';
      osc.frequency.setValueAtTime(freq, t0);
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(vol || 0.12, t0 + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + dur + 0.05);
    }

    /** 滚动滴答，pitch 0~1 随减速降低 */
    function tick(pitch) {
      if (muted) return;
      const f = 620 + (pitch || 0) * 320;
      tone(f, 0, 0.05, 'square', 0.045);
    }

    function lock() {
      tone(520, 0, 0.12, 'triangle', 0.1);
      tone(780, 0.06, 0.16, 'triangle', 0.09);
    }

    function fanfare() {
      if (muted) return;
      const notes = [523.25, 659.25, 783.99, 1046.5];
      notes.forEach((f, i) => {
        tone(f, i * 0.11, 0.5, 'triangle', 0.13);
        tone(f / 2, i * 0.11, 0.5, 'sine', 0.07);
      });
      // 结尾和弦
      [523.25, 659.25, 783.99, 1046.5].forEach((f) => {
        tone(f, 0.5, 1.1, 'triangle', 0.1);
      });
      // 高频闪亮
      for (let i = 0; i < 8; i++) {
        tone(1200 + Math.random() * 1600, 0.4 + i * 0.07, 0.18, 'sine', 0.045);
      }
    }

    function start() {
      ensure();
      tone(392, 0, 0.12, 'triangle', 0.1);
      tone(523.25, 0.1, 0.18, 'triangle', 0.1);
    }

    return { ensure, setMuted, isMuted, tick, lock, fanfare, start };
  })();
  window.Sound = Sound;
})();
