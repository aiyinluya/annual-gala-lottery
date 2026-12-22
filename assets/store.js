/* ============================================================
 * store.js — 数据模型 / 本地持久化 / Excel 导入导出 / 抽奖算法
 * 全局对象：Store、ExcelIO
 * ============================================================ */
(function () {
  'use strict';

  // 部分浏览器的 HTMLCollection 没有 forEach，统一补齐
  if (typeof HTMLCollection !== 'undefined' && !HTMLCollection.prototype.forEach) {
    HTMLCollection.prototype.forEach = Array.prototype.forEach;
  }

  const STORAGE_KEY = 'annual-gala-lottery-v1';
  const DEFAULT = window.DEFAULT_LOTTERY_DATA || { title: '年会抽奖', employees: [], prizes: [] };

  function uid(prefix) {
    return prefix + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  function nowText() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  }

  function clone(v) { return JSON.parse(JSON.stringify(v)); }

  /* ---------------- 状态 ---------------- */

  function buildDefaultState() {
    return {
      title: DEFAULT.title || '年会抽奖',
      mode: 'tier',                 // tier=按奖项抽取  bag=随机福袋
      sound: true,
      excludeWon: true,
      employees: (DEFAULT.employees || []).map((e) => ({
        id: e.empNo ? 'no_' + e.empNo : uid('emp'),
        empNo: e.empNo || '',
        name: e.name,
        dept: e.dept || '',
        note: e.note || '',
        active: e.active === false ? false : true
      })),
      prizes: (DEFAULT.prizes || []).map((p) => ({
        id: uid('prize'),
        level: p.level || '奖品',
        name: p.name || '',
        qty: Number(p.qty) || 1,
        perRound: Number(p.perRound) || 1,
        weight: Number(p.weight) || 1,
        image: p.image || '',
        desc: p.desc || ''
      })),
      winners: [],
      roundSeq: 0,
      fixed: { prizeId: '', level: '', empId: '', empName: '', reserve: false }
    };
  }

  let state = load();
  const listeners = [];

  // 把任意来源（本地存储 / 备份文件）的数据补齐字段、纠正类型，避免脏数据导致白屏
  function normalizeState(parsed) {
    const base = buildDefaultState();
    const src = parsed && typeof parsed === 'object' ? parsed : {};
    const merged = Object.assign({}, base, src);
    merged.fixed = Object.assign({}, base.fixed, src.fixed || {});
    if (!Array.isArray(merged.employees)) merged.employees = [];
    // 旧版本数据没有 active 字段，默认全部参与
    merged.employees = merged.employees.map((e) => Object.assign({ active: true }, e, {
      active: e.active === false ? false : true
    }));
    if (!Array.isArray(merged.prizes)) merged.prizes = [];
    if (!Array.isArray(merged.winners)) merged.winners = [];
    if (!Number.isFinite(merged.roundSeq) || merged.roundSeq < 0) {
      merged.roundSeq = merged.winners.reduce((m, w) => Math.max(m, Number(w.round) || 0), 0);
    }
    if (typeof merged.title !== 'string' || !merged.title.trim()) merged.title = base.title;
    return merged;
  }

  function load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return buildDefaultState();
      return normalizeState(JSON.parse(raw));
    } catch (e) {
      console.warn('读取本地数据失败，使用示例数据', e);
      return buildDefaultState();
    }
  }

  let saveTimer = null;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      } catch (e) {
        console.error('保存失败（可能是图片过大）', e);
        if (window.UI) UI.toast('本地存储已满，请减少图片数量或大小', 'error');
      }
    }, 60);
    emit();
  }
  function saveNow() {
    clearTimeout(saveTimer);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      return true;
    } catch (e) {
      console.error('保存失败（可能是图片过大或存储已满）', e);
      if (window.UI) UI.toast('本地存储已满，本次修改可能无法保存，请减少奖品图片或导出记录后清理', 'error');
      return false;
    }
  }

  function emit() {
    listeners.forEach((fn) => { try { fn(state); } catch (e) { console.error(e); } });
  }
  function subscribe(fn) { listeners.push(fn); return () => { const i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1); }; }

  function resetAll() {
    state = buildDefaultState();
    save();
    return state;
  }

  /* ---------------- 查询 ---------------- */

  function getState() { return state; }

  function prizeWonCount(prizeId) {
    return state.winners.filter((w) => w.prizeId === prizeId).length;
  }

  function employeeWon(empId) {
    return state.winners.some((w) => w.empId === empId);
  }

  function resolveFixedPrize() {
    const f = state.fixed;
    if (!f) return null;
    return state.prizes.find((p) => p.id === f.prizeId) ||
           state.prizes.find((p) => p.level === f.level) || null;
  }
  function resolveFixedEmployee() {
    const f = state.fixed;
    if (!f || !f.empId) return null;
    return state.employees.find((e) => e.id === f.empId) ||
           state.employees.find((e) => e.name === f.empName) || null;
  }

  /** 当前奖项可参与随机的员工池 */
  function candidatePool(prizeId) {
    const wonIds = new Set();
    if (state.excludeWon) state.winners.forEach((w) => wonIds.add(w.empId));

    const f = state.fixed;
    const lockedReserve = !!(f && f.reserve && f.empId &&
      f.prizeId !== prizeId && f.level);
    const fixedPrize = resolveFixedPrize();
    const reserveForOther = lockedReserve && (!fixedPrize || fixedPrize.id !== prizeId);

    return state.employees.filter((e) => {
      if (e.active === false) return false; // 标记为不参与（领导/工作人员/请假等）
      if (wonIds.has(e.id)) return false;
      if (reserveForOther && (e.id === f.empId || e.name === f.empName)) return false;
      return true;
    });
  }

  /** 加密安全的无放回抽样（拒绝采样，避免取模偏差） */
  function secureSample(arr, k) {
    const a = arr.slice();
    k = Math.min(k, a.length);
    const limit = Math.floor(0xFFFFFFFF / a.length) * a.length;
    for (let i = a.length - 1; i > 0; i--) {
      let j;
      do {
        j = crypto.getRandomValues(new Uint32Array(1))[0];
      } while (j >= limit);
      j = j % (i + 1);
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a.slice(0, k);
  }

  /**
   * 执行一轮抽奖
   * @returns {{ok:boolean, winners?:Array, warning?:string, error?:string}}
   */
  function drawRound(prizeId, count) {
    const prize = state.prizes.find((p) => p.id === prizeId);
    if (!prize) return { ok: false, error: '请先选择奖项' };

    const remaining = prize.qty - prizeWonCount(prizeId);
    if (remaining <= 0) return { ok: false, error: '该奖项已抽完' };

    let need = Math.max(1, Math.floor(count) || 1);
    need = Math.min(need, remaining);

    let pool = candidatePool(prizeId);
    let warning = '';

    // 内定逻辑
    let forcedEmp = null;
    const f = state.fixed;
    const fixedPrize = resolveFixedPrize();
    if (f && f.empId && fixedPrize && fixedPrize.id === prize.id) {
      const emp = resolveFixedEmployee();
      if (!emp) {
        warning = '指定的中奖人已不在名单中，本轮按随机抽取。';
      } else if (emp.active === false) {
        warning = `指定中奖人「${emp.name}」当前为不参与状态，本轮按随机抽取。`;
      } else if (state.excludeWon && employeeWon(emp.id)) {
        warning = `指定中奖人「${emp.name}」已有中奖记录，本轮按随机抽取。`;
      } else {
        forcedEmp = emp;
        if (!pool.some((e) => e.id === emp.id)) pool.push(emp);
      }
    }

    if (pool.length === 0) {
      return { ok: false, error: '可参与抽奖的人员不足（可能都已中奖）' };
    }
    need = Math.min(need, pool.length);

    let picked = secureSample(pool, need);

    if (forcedEmp && need >= 1 && !picked.some((e) => e.id === forcedEmp.id)) {
      picked[need - 1] = forcedEmp;
      warning = warning || '';
    }

    state.roundSeq += 1;
    const round = state.roundSeq;
    const time = nowText();
    const records = picked.map((emp) => ({
      id: uid('win'),
      round,
      time,
      prizeId: prize.id,
      level: prize.level,
      prizeName: prize.name,
      image: prize.image || '',
      empId: emp.id,
      empName: emp.name,
      empNo: emp.empNo || '',
      dept: emp.dept || '',
      forced: !!(forcedEmp && emp.id === forcedEmp.id)
    }));
    state.winners.push(...records);
    save();
    return { ok: true, winners: records, warning };
  }

  /** 随机福袋：在仍有剩余数量的奖品中按权重选一个 */
  function pickBagPrize() {
    const avail = state.prizes.filter((p) => p.qty - prizeWonCount(p.id) > 0);
    if (!avail.length) return null;
    const total = avail.reduce((sum, p) => sum + Math.max(0, Number(p.weight) || 0), 0);
    if (total <= 0) return avail[(Math.random() * avail.length) | 0];
    const rnd = crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296 * total;
    let acc = 0;
    for (const p of avail) {
      acc += Math.max(0, Number(p.weight) || 0);
      if (rnd <= acc) return p;
    }
    return avail[avail.length - 1];
  }

  function undoLastRound() {
    if (!state.winners.length) return 0;
    const maxRound = Math.max(...state.winners.map((w) => w.round));
    const before = state.winners.length;
    state.winners = state.winners.filter((w) => w.round !== maxRound);
    // 轮次序号回退到剩余记录的最大轮，避免撤销后再抽出现跳号
    state.roundSeq = state.winners.length
      ? Math.max(...state.winners.map((w) => w.round))
      : 0;
    save();
    return before - state.winners.length;
  }

  function resetWinners() {
    state.winners = [];
    state.roundSeq = 0;
    save();
  }

  /* ---------------- 员工 / 奖品维护 ---------------- */

  function findEmployeeMatch(emp) {
    // 工号是唯一标识：填了工号就只按工号匹配，避免同名不同人被合并；
    // 只有工号为空时，才退化为按姓名匹配。
    if (emp.empNo) {
      return state.employees.find((e) => e.empNo === emp.empNo) || null;
    }
    if (emp.name) {
      return state.employees.find((e) => e.name === emp.name) || null;
    }
    return null;
  }

  function upsertEmployee(emp) {
    const exist = findEmployeeMatch(emp);
    if (exist) {
      exist.name = emp.name;
      exist.dept = emp.dept || exist.dept;
      if (emp.empNo) exist.empNo = emp.empNo;
      if (emp.active !== undefined) exist.active = emp.active !== false;
      return 'updated';
    }
    state.employees.push({
      id: emp.empNo ? 'no_' + emp.empNo : uid('emp'),
      empNo: emp.empNo || '',
      name: emp.name,
      dept: emp.dept || '',
      note: emp.note || '',
      active: emp.active === false ? false : true
    });
    return 'added';
  }

  function setEmployeeActive(id, active) {
    const emp = state.employees.find((e) => e.id === id);
    if (!emp) return;
    emp.active = !!active;
    const ok = saveNow(); // 立即落盘，避免快速关闭页面时最后一次切换丢失
    emit();
    return ok;
  }

  function deleteEmployee(id) {
    state.employees = state.employees.filter((e) => e.id !== id);
    save();
  }

  function normalizePrize(p) {
    const qty = Math.max(1, Math.floor(Number(p.qty)) || 1);
    const perRound = Math.max(1, Math.floor(Number(p.perRound)) || 1);
    let weight = Number(p.weight);
    // 权重允许为 0（福袋中不被随机选中），但负数/NaN 回退为 1
    if (!Number.isFinite(weight) || weight < 0) weight = 1;
    return Object.assign({}, p, { qty, perRound, weight });
  }

  function addPrize(p) {
    const base = {
      id: uid('prize'), level: '奖品', name: '', qty: 1, perRound: 1,
      weight: 1, image: '', desc: ''
    };
    state.prizes.push(Object.assign(base, normalizePrize(p)));
    save();
  }
  function deletePrize(id) {
    state.prizes = state.prizes.filter((p) => p.id !== id);
    save();
  }

  function updateSettings(patch) {
    Object.assign(state, patch);
    save();
  }
  function saveFixed(patch) {
    state.fixed = Object.assign({}, state.fixed, patch);
    save();
  }

  /* ---------------- Excel 导入 ---------------- */

  function normHeader(v) {
    return String(v == null ? '' : v).trim().toLowerCase().replace(/[\s\*（）\(\)\/\\:：]/g, '');
  }

  function matchColumn(headers, aliases) {
    const normed = headers.map(normHeader);
    for (const alias of aliases) {
      const a = normHeader(alias);
      const idx = normed.findIndex((h) => h === a || h.includes(a));
      if (idx >= 0) return idx;
    }
    return -1;
  }

  // 参与状态列：留空默认参与；出现“不参与/离职/请假/工作人员”等视为不参与
  function parseActiveValue(v) {
    const s = String(v == null ? '' : v).trim().toLowerCase();
    if (!s) return true;
    const inactiveHints = [
      '不参与', '不参加', '不抽奖', '不进入', '排除', '回避', '离职', '请假',
      '缺席', '外派', '嘉宾', '工作人员', '主持', '否', 'false', 'inactive', 'exclude', 'no'
    ];
    return !inactiveHints.some((k) => s.includes(k.toLowerCase()));
  }

  function pickSheet(wb, keywords) {
    const names = wb.SheetNames;
    for (const kw of keywords) {
      const n = names.find((s) => s.includes(kw));
      if (n) return wb.Sheets[n];
    }
    return wb.Sheets[names[0]];
  }

  function findHeaderRow(rows, mustContain) {
    for (let i = 0; i < Math.min(rows.length, 10); i++) {
      const cells = (rows[i] || []).map(normHeader);
      if (cells.some((c) => mustContain.some((k) => c.includes(k)))) return i;
    }
    return 0;
  }

  async function readWorkbook(file) {
    const buf = await file.arrayBuffer();
    const isCSV = /\.csv$/i.test(file.name);
    if (isCSV) {
      let text;
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
      } catch (e) {
        text = new TextDecoder('gbk').decode(buf);
      }
      return XLSX.read(text, { type: 'string' });
    }
    return XLSX.read(buf, { type: 'array' });
  }

  async function importEmployees(file) {
    const wb = await readWorkbook(file);
    const sheet = pickSheet(wb, ['员工', '名单', '人员']);
    const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
    if (!rows.length) throw new Error('表格内容为空');

    const hIdx = findHeaderRow(rows, ['姓名', '名字']);
    const headers = rows[hIdx] || [];
    const cNo = matchColumn(headers, ['工号', '员工编号', '编号', 'empno', 'id']);
    const cName = matchColumn(headers, ['姓名', '名字', '员工姓名', 'name']);
    const cDept = matchColumn(headers, ['部门', '中心', '团队', 'department', 'dept']);
    const cNote = matchColumn(headers, ['备注', '说明', 'note']);
    const cActive = matchColumn(headers, ['参与状态', '抽奖资格', '是否参与', '参与抽奖', '资格状态', '是否抽奖']);
    if (cName < 0) throw new Error('未找到「姓名」列，请使用标准模板');

    let added = 0, updated = 0, skipped = 0, inactive = 0;
    for (let r = hIdx + 1; r < rows.length; r++) {
      const row = rows[r] || [];
      const name = String(row[cName] || '').trim();
      if (!name) { skipped++; continue; }
      const active = cActive >= 0 ? parseActiveValue(row[cActive]) : undefined;
      if (active === false) inactive++;
      const result = upsertEmployee({
        empNo: cNo >= 0 ? String(row[cNo] || '').trim() : '',
        name,
        dept: cDept >= 0 ? String(row[cDept] || '').trim() : '',
        note: cNote >= 0 ? String(row[cNote] || '').trim() : '',
        active
      });
      if (result === 'added') added++; else updated++;
    }
    save();
    return { added, updated, skipped, inactive, total: state.employees.length };
  }

  /** 从 xlsx 压缩包中提取嵌入图片，返回 { 工作表名: { 行号(0基): dataURL } } */
  async function extractEmbeddedImages(buf) {
    const result = {};
    let zip;
    try {
      zip = await JSZip.loadAsync(buf);
    } catch (e) { return result; }

    const get = async (path) => {
      const f = zip.file(path);
      return f ? f.async('string') : null;
    };
    const resolvePath = (baseDir, target) => {
      // OPC 中以 "/" 开头的 Target 是相对包根的绝对路径
      if (target.startsWith('/')) return target.replace(/^\//, '');
      const out = [];
      for (const p of (baseDir + '/' + target).split('/')) {
        if (p === '..') out.pop();
        else if (p && p !== '.') out.push(p);
      }
      return out.join('/');
    };

    const wbXml = await get('xl/workbook.xml');
    const wbRels = await get('xl/_rels/workbook.xml.rels');
    if (!wbXml || !wbRels) return result;

    const doc = new DOMParser().parseFromString(wbXml, 'application/xml');
    const relsDoc = new DOMParser().parseFromString(wbRels, 'application/xml');
    const relMap = {};
    relsDoc.getElementsByTagName('Relationship').forEach((rel) => {
      relMap[rel.getAttribute('Id')] = rel.getAttribute('Target');
    });

    const sheets = doc.getElementsByTagName('sheet');
    for (const sheetEl of sheets) {
      const sheetName = sheetEl.getAttribute('name');
      const rid = sheetEl.getAttribute('r:id') ||
        sheetEl.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
      let target = relMap[rid];
      if (!target) continue;
      if (target.startsWith('/')) target = target.slice(1);
      else if (!target.startsWith('xl/')) target = 'xl/' + target;
      const sheetPath = target;
      const sheetXml = await get(sheetPath);
      if (!sheetXml) continue;

      const sDoc = new DOMParser().parseFromString(sheetXml, 'application/xml');
      const drawingEls = sDoc.getElementsByTagName('drawing');
      if (!drawingEls.length) continue;
      const dRid = drawingEls[0].getAttribute('r:id') ||
        drawingEls[0].getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');

      const sheetDir = sheetPath.split('/').slice(0, -1).join('/');

      // drawing 的关系位于工作表自己的 _rels/sheetN.xml.rels
      const sheetBase = sheetPath.split('/').pop();
      const sheetRelsXml = await get(sheetDir + '/_rels/' + sheetBase + '.rels');
      const sheetRelMap = {};
      if (sheetRelsXml) {
        const srDoc = new DOMParser().parseFromString(sheetRelsXml, 'application/xml');
        srDoc.getElementsByTagName('Relationship').forEach((rel) => {
          sheetRelMap[rel.getAttribute('Id')] = rel.getAttribute('Target');
        });
      }

      const dTarget = sheetRelMap[dRid];
      if (!dTarget) continue;
      const drawingPath = resolvePath(sheetDir, dTarget);
      const drawingXml = await get(drawingPath);
      if (!drawingXml) continue;

      const dDoc = new DOMParser().parseFromString(drawingXml, 'application/xml');
      const dDir = drawingPath.split('/').slice(0, -1).join('/');

      // drawing 关系文件
      const dFile = drawingPath.split('/').pop();
      const dRelsPath = dDir + '/_rels/' + dFile + '.rels';
      const dRelsXml = await get(dRelsPath);
      const imgRelMap = {};
      if (dRelsXml) {
        const drDoc = new DOMParser().parseFromString(dRelsXml, 'application/xml');
        drDoc.getElementsByTagName('Relationship').forEach((rel) => {
          imgRelMap[rel.getAttribute('Id')] = rel.getAttribute('Target');
        });
      }

      const rowMap = {};
      const anchors = dDoc.getElementsByTagName('*');
      for (const anchor of anchors) {
        const ln = anchor.localName;
        if (ln !== 'twoCellAnchor' && ln !== 'oneCellAnchor' && ln !== 'absoluteAnchor') continue;

        let row = -1;
        for (const child of anchor.getElementsByTagName('*')) {
          if (child.localName === 'from') {
            for (const fc of child.getElementsByTagName('*')) {
              if (fc.localName === 'row') { row = parseInt(fc.textContent, 10); break; }
            }
            break;
          }
        }
        let embedRid = '';
        for (const blip of anchor.getElementsByTagName('*')) {
          if (blip.localName === 'blip') {
            embedRid = blip.getAttribute('r:embed') ||
              blip.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'embed') ||
              '';
            if (embedRid) break;
          }
        }
        if (row < 0 || !embedRid || !imgRelMap[embedRid]) continue;

        const imgPath = resolvePath(dDir, imgRelMap[embedRid]);
        const imgFile = zip.file(imgPath);
        if (!imgFile) continue;
        const b64 = await imgFile.async('base64');
        const ext = (imgPath.split('.').pop() || 'png').toLowerCase();
        const mime = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg'
          : ext === 'gif' ? 'image/gif'
          : ext === 'webp' ? 'image/webp' : 'image/png';
        if (!rowMap[row]) rowMap[row] = `data:${mime};base64,${b64}`;
      }
      if (Object.keys(rowMap).length) result[sheetName] = rowMap;
    }
    return result;
  }

  function compressImage(dataUrl, maxSize) {
    maxSize = maxSize || 420;
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
        const w = Math.round(img.width * scale);
        const h = Math.round(img.height * scale);
        const canvas = document.createElement('canvas');
        canvas.width = w; canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        try { resolve(canvas.toDataURL('image/jpeg', 0.85)); }
        catch (e) { resolve(dataUrl); }
      };
      img.onerror = () => resolve(dataUrl);
      img.src = dataUrl;
    });
  }

  async function importPrizes(file) {
    const buf = await file.arrayBuffer();
    const wb = XLSX.read(buf, { type: 'array' });
    const sheet = pickSheet(wb, ['奖品', '奖项', '礼品']);
    const sheetName = wb.SheetNames.find((n) => n === (function () {
      for (const kw of ['奖品', '奖项', '礼品']) { const x = wb.SheetNames.find((s) => s.includes(kw)); if (x) return x; }
      return wb.SheetNames[0];
    })());
    const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
    if (!rows.length) throw new Error('奖品表内容为空');

    const hIdx = findHeaderRow(rows, ['奖品名称', '名称', '奖品']);
    const headers = rows[hIdx] || [];
    const cLevel = matchColumn(headers, ['奖项等级', '奖项级别', '奖项', '等级', '奖等']);
    const cName = matchColumn(headers, ['奖品名称', '奖品名', '礼品名称', '奖品', '名称']);
    const cQty = matchColumn(headers, ['奖品数量', '数量', '总数', '名额']);
    const cPer = matchColumn(headers, ['每轮抽取人数', '每轮人数', '单次抽取人数', '每轮', '一轮人数']);
    const cWeight = matchColumn(headers, ['中奖权重', '权重', '中奖概率', '概率', '中奖率']);
    const cUrl = matchColumn(headers, ['图片链接', '图片地址', '图片url', 'url']);
    const cDesc = matchColumn(headers, ['奖品说明', '说明', '描述', '备注']);
    if (cName < 0) throw new Error('未找到「奖品名称」列，请使用标准模板');

    let imageMap = {};
    try {
      imageMap = (await extractEmbeddedImages(buf))[sheetName] || {};
      // 兜底：只有一个工作表有图时直接使用
      if (!Object.keys(imageMap).length) {
        const all = await extractEmbeddedImages(buf);
        const keys = Object.keys(all);
        if (keys.length === 1) imageMap = all[keys[0]];
      }
    } catch (e) { console.warn('解析嵌入图片失败', e); }

    const prizes = [];
    for (let r = hIdx + 1; r < rows.length; r++) {
      const row = rows[r] || [];
      const name = String(row[cName] || '').trim();
      if (!name) continue;
      const qtyParsed = parseInt(row[cQty], 10);
      const qty = Number.isFinite(qtyParsed) && qtyParsed > 0 ? Math.floor(qtyParsed) : 1;
      const perParsed = parseInt(row[cPer], 10);
      const perRound = Number.isFinite(perParsed) && perParsed > 0 ? Math.floor(perParsed) : qty;
      const weightParsed = parseFloat(row[cWeight]);
      const weight = Number.isFinite(weightParsed) ? weightParsed : 1; // 0 是合法权重
      let img = imageMap[r] || '';
      if (!img && cUrl >= 0) img = String(row[cUrl] || '').trim();
      if (img && img.startsWith('data:')) img = await compressImage(img);

      prizes.push(normalizePrize({
        id: uid('prize'),
        level: cLevel >= 0 ? String(row[cLevel] || '').trim() || '奖品' : '奖品',
        name,
        qty,
        perRound,
        weight,
        image: img,
        desc: cDesc >= 0 ? String(row[cDesc] || '').trim() : ''
      }));
    }
    if (!prizes.length) throw new Error('没有解析到有效奖品行');

    state.prizes = prizes;
    // 内定奖项按等级重新关联
    if (state.fixed.level) {
      const hit = prizes.find((p) => p.level === state.fixed.level);
      if (hit) state.fixed.prizeId = hit.id;
    }
    save();
    return { count: prizes.length, withImage: prizes.filter((p) => p.image).length };
  }

  /* ---------------- 导出 ---------------- */

  function winnerExportRows() {
    return state.winners
      .slice()
      .sort((a, b) => a.round - b.round || a.time.localeCompare(b.time))
      .map((w, i) => ({
        '序号': i + 1,
        '轮次': w.round,
        '中奖时间': w.time,
        '奖项': w.level,
        '奖品': w.prizeName,
        '姓名': w.empName,
        '工号': w.empNo,
        '部门': w.dept,
        '领取签字': '',
        '备注': ''
      }));
  }

  // 单独构建工作表，便于自动化校验列结构
  function buildWinnerWorkbook() {
    const rows = winnerExportRows();
    if (!rows.length) throw new Error('还没有中奖记录');
    const ws = XLSX.utils.json_to_sheet(rows);
    ws['!cols'] = [
      { wch: 6 }, { wch: 6 }, { wch: 20 }, { wch: 10 }, { wch: 26 },
      { wch: 12 }, { wch: 14 }, { wch: 16 }, { wch: 14 }, { wch: 18 }
    ];
    // 冻结表头并开启筛选，方便行政现场打印/核对
    ws['!views'] = [{ state: 'frozen', ySplit: 1 }];
    ws['!autofilter'] = {
      ref: XLSX.utils.encode_range({
        s: { r: 0, c: 0 },
        e: { r: rows.length, c: 9 }
      })
    };
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, '中奖名单');
    return wb;
  }

  function timestampName() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  }

  function exportWinners() {
    const wb = buildWinnerWorkbook();
    XLSX.writeFile(wb, `中奖名单_${timestampName()}.xlsx`);
  }

  /* ---------------- 备份 / 恢复 ---------------- */

  function buildBackup() {
    return {
      app: 'annual-gala-lottery',
      version: 1,
      exportedAt: nowText(),
      state: clone(state)
    };
  }

  function exportBackup() {
    const payload = JSON.stringify(buildBackup(), null, 2);
    const blob = new Blob([payload], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `年会抽奖备份_${timestampName()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  // 解析并校验备份文本，返回规范化后的状态；不直接覆盖当前数据
  function parseBackup(text) {
    let data;
    try {
      data = JSON.parse(text);
    } catch (e) {
      throw new Error('文件不是有效的备份（JSON 解析失败）');
    }
    // 兼容两种格式：{app,state} 包装格式，或直接导出的 state
    const payload = data && data.app === 'annual-gala-lottery' && data.state ? data.state : data;
    if (!payload || typeof payload !== 'object') {
      throw new Error('备份内容为空或格式不正确');
    }
    if (!Array.isArray(payload.employees) && !Array.isArray(payload.prizes) && !Array.isArray(payload.winners)) {
      throw new Error('备份中缺少员工、奖品或中奖记录数据');
    }
    return normalizeState(payload);
  }

  // 覆盖式恢复，返回数据摘要；持久化失败时明确告知
  function importBackupText(text) {
    const next = parseBackup(text);
    state = next;
    const saved = saveNow();
    emit();
    return {
      saved,
      title: next.title,
      employees: next.employees.length,
      prizes: next.prizes.length,
      winners: next.winners.length
    };
  }

  window.Store = {
    uid, nowText, clone,
    get state() { return state; },
    subscribe, save, saveNow, resetAll,
    prizeWonCount, employeeWon, resolveFixedPrize, resolveFixedEmployee, candidatePool,
    drawRound, pickBagPrize, undoLastRound, resetWinners,
    upsertEmployee, setEmployeeActive, deleteEmployee, addPrize, deletePrize,
    updateSettings, saveFixed,
    importEmployees, importPrizes, exportWinners,
    buildWinnerWorkbook, winnerExportRows,
    buildBackup, exportBackup, parseBackup, importBackupText
  };
})();
