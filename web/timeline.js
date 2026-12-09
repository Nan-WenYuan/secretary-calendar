(() => {
  'use strict';
  if (window.SecretaryTimeline) return;

  const pad2 = (n) => String(n).padStart(2, '0');
  const toMin = (hhmm) => { const p = String(hhmm || '00:00').split(':').map(Number); return (p[0] || 0) * 60 + (p[1] || 0); };
  const fmtMin = (m) => `${pad2(Math.floor(m / 60))}:${pad2(m % 60)}`;
  const fmtDur = (m) => (m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''}` : `${m}m`);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const esc = (s) => String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function computeLayout(items, isToday, availH, cfg) {
    const lunchS = Math.floor(toMin(cfg.lunchStart || '12:00') / 60);
    const lunchE = Math.max(lunchS + 1, Math.ceil(toMin(cfg.lunchEnd || '14:00') / 60));
    const workSH = Math.floor(toMin(cfg.workStart || '08:30') / 60);
    const workEH = Math.floor(toMin(cfg.workEnd || '18:00') / 60);

    const activeHours = new Set([workSH, workEH]);
    const density = new Array(24).fill(0);
    if (isToday) {
      const nh = new Date().getHours();
      activeHours.add(Math.max(0, nh - 1));
      activeHours.add(nh);
      activeHours.add(Math.min(23, nh + 1));
    }

    for (const item of items) {
      const sM = toMin(item.start);
      const eM = Math.max(sM + 15, toMin(item.end));
      const shortBoost = (eM - sM) <= 25 ? 0.65 : 0;
      for (let h = Math.max(0, Math.floor(sM / 60)); h <= Math.min(23, Math.floor((eM - 1) / 60)); h++) {
        activeHours.add(h);
        density[h] += 1 + shortBoost;
      }
    }

    const segs = [];
    let h = 0;
    while (h < 24) {
      if (h === lunchS) { segs.push({ startH: lunchS, endH: lunchE, kind: 'lunch', weight: 0, height: 26, top: 0 }); h = lunchE; continue; }
      if (activeHours.has(h)) {
        const w = 1 + Math.min(1.4, Math.max(0, density[h] - 1) * 0.42);
        segs.push({ startH: h, endH: h + 1, kind: 'expanded', weight: w, height: 0, top: 0 });
        h += 1;
      } else {
        const s = h;
        while (h < 24 && h !== lunchS && !activeHours.has(h)) h += 1;
        segs.push({ startH: s, endH: h, kind: 'collapsed', weight: 0, height: 26, top: 0 });
      }
    }

    const fixed = segs.filter((s) => s.kind !== 'expanded').reduce((a, s) => a + s.height, 0);
    const totalW = segs.filter((s) => s.kind === 'expanded').reduce((a, s) => a + s.weight, 0);
    const unit = totalW > 0 ? Math.max(120, availH - fixed) / totalW : 28;
    let cursor = 0;
    for (const seg of segs) {
      seg.top = cursor;
      if (seg.kind === 'expanded') seg.height = unit * seg.weight;
      cursor += seg.height;
    }
    if (cursor > availH && cursor > 0) {
      const scale = availH / cursor;
      cursor = 0;
      for (const seg of segs) { seg.top = cursor; seg.height *= scale; cursor += seg.height; }
    }
    return { segs, totalH: cursor };
  }

  function minToY(mins, layout) {
    const c = Math.max(0, Math.min(1440, mins));
    for (const seg of layout.segs) {
      const sMin = seg.startH * 60, eMin = seg.endH * 60;
      if (c >= sMin && c <= eMin) return seg.top + ((c - sMin) / (eMin - sMin)) * seg.height;
    }
    return layout.totalH;
  }

  function yToMin(y, layout) {
    for (const seg of layout.segs) {
      if (y >= seg.top && y <= seg.top + seg.height) {
        const r = seg.height > 0 ? (y - seg.top) / seg.height : 0;
        return Math.round(seg.startH * 60 + r * (seg.endH - seg.startH) * 60);
      }
    }
    return 0;
  }

  function assignColumns(sorted) {
    const groups = [];
    let curGroup = [], groupEnd = -1;
    for (const ev of sorted) {
      const s = toMin(ev.start), e = Math.max(s + 15, toMin(ev.end));
      if (curGroup.length === 0 || s < groupEnd) {
        curGroup.push({ ev, s, e, col: 0, totalCols: 1 });
        groupEnd = Math.max(groupEnd, e);
      } else {
        groups.push(curGroup);
        curGroup = [{ ev, s, e, col: 0, totalCols: 1 }];
        groupEnd = e;
      }
    }
    if (curGroup.length) groups.push(curGroup);

    const out = [];
    for (const grp of groups) {
      const colEnds = [];
      for (const node of grp) {
        let placed = colEnds.findIndex((end) => end <= node.s);
        if (placed === -1) { placed = colEnds.length; colEnds.push(node.e); }
        else colEnds[placed] = node.e;
        node.col = placed;
      }
      for (const node of grp) { node.totalCols = colEnds.length; out.push(node); }
    }
    return out;
  }

  function render(canvasEl, items, selectedDate, today, cfg) {
    if (canvasEl._tlDragging) return;
    const wrap = canvasEl.parentElement;
    const availH = Math.max(300, (wrap ? wrap.clientHeight : 560) - 22);
    const isToday = selectedDate === today;
    const layout = computeLayout(items, isToday, availH, cfg);
    canvasEl.style.height = `${layout.totalH}px`;

    const wsStr = cfg.workStart || '08:30', weStr = cfg.workEnd || '18:00';
    const lsStr = cfg.lunchStart || '12:00', leStr = cfg.lunchEnd || '14:00';
    const workTop = minToY(toMin(wsStr), layout), workBot = minToY(toMin(weStr), layout);
    const nowMin = new Date().getHours() * 60 + new Date().getMinutes();
    const nowTop = isToday ? minToY(nowMin, layout) : -999;

    const wsH = Math.floor(toMin(wsStr) / 60), weH = Math.floor(toMin(weStr) / 60);
    const showWs = layout.segs.some((s) => s.kind === 'expanded' && s.startH === wsH) && Math.abs(workTop - nowTop) >= 16;
    const showWe = layout.segs.some((s) => s.kind === 'expanded' && (s.startH === weH || s.startH === weH - 1)) && Math.abs(workBot - nowTop) >= 16;
    const nearSpecial = (y) => Math.abs(y - nowTop) < 18 || (showWs && Math.abs(y - workTop) < 18) || (showWe && Math.abs(y - workBot) < 18);

    let html = isToday ? `<div class="tl-past-veil" style="height:${Math.max(0, nowTop)}px"></div>` : '';
    html += `<div class="tl-work-zone" style="top:${workTop}px;height:${Math.max(0, workBot - workTop)}px">
      ${showWs ? `<span class="tl-work-mark start">上班 ${esc(wsStr)}</span>` : ''}
      ${showWe ? `<span class="tl-work-mark end">下班 ${esc(weStr)}</span>` : ''}
    </div>`;

    for (let i = 0; i < layout.segs.length; i++) {
      const seg = layout.segs[i];
      const prev = i > 0 ? layout.segs[i - 1] : null;
      const prevHasEnd = prev && (prev.kind === 'collapsed' || prev.kind === 'lunch');
      const sStr = pad2(seg.startH), eStr = pad2(seg.endH), midY = seg.top + seg.height * 0.5;

      if (seg.kind === 'lunch') {
        html += `<div class="tl-hour-row collapsed" style="height:${seg.height}px">
          ${!nearSpecial(midY) ? `<span class="tl-hour-label">${esc(lsStr)}-${esc(leStr)}</span>` : ''}
          <div class="tl-lunch-zone"><span class="tl-lunch-pill">午休吃饭</span></div>
        </div>`;
      } else if (seg.kind === 'collapsed') {
        html += `<div class="tl-hour-row collapsed" style="height:${seg.height}px">
          ${!nearSpecial(midY) ? `<span class="tl-hour-label">${sStr}:00-${eStr}:00</span>` : ''}
          <div class="tl-collapsed-bar"><span class="tl-collapsed-hint">已折叠 · ${seg.endH - seg.startH}h 空闲</span></div>
        </div>`;
      } else {
        const showMain = !prevHasEnd && !nearSpecial(seg.top);
        const showHalf = seg.height >= 42 && !nearSpecial(seg.top + seg.height * 0.5);
        const halfHtml = seg.height >= 42 ? `<div class="tl-half-line">${showHalf ? `<span class="tl-half-label">${sStr}:30</span>` : ''}</div>` : '';
        html += `<div class="tl-hour-row" style="height:${seg.height}px">${showMain ? `<span class="tl-hour-label">${sStr}:00</span>` : ''}${halfHtml}</div>`;
      }
    }

    html += `<div class="tl-hover-cursor" id="tlHoverCursor"><span class="tl-hover-pill" id="tlHoverPill">+ 00:00</span></div>`;
    if (isToday) {
      html += `<div class="tl-now-line" style="top:${nowTop}px"><span class="tl-now-dot"></span><span class="tl-now-pill">${new Date().toTimeString().slice(0, 5)}</span></div>`;
    }

    const placed = assignColumns(items.slice().sort((a, b) => a.start.localeCompare(b.start)));
    const colBottom = {};
    for (const node of placed) {
      const item = node.ev;
      const topPx = Math.min(layout.totalH - 24, Math.max(minToY(node.s, layout), (colBottom[node.col] ?? -999) + 2));
      const heightPx = Math.min(layout.totalH - topPx, Math.max(23, minToY(node.e, layout) - topPx));
      colBottom[node.col] = topPx + heightPx;
      const colW = 100 / node.totalCols;
      const leftStyle = `left:calc(6px + ${(node.col * colW).toFixed(2)}%);width:calc(${colW.toFixed(2)}% - 12px);`;

      const isMissed = isToday && item.status === 'pending' && toMin(item.end) < nowMin;
      const sCls = item.status === 'active' ? 's-active' : (item.status === 'done' ? 's-done' : (isMissed ? 's-missed' : ''));
      const canWrap = heightPx >= 52;
      const missedBadge = isMissed ? `<span class="tl-missed-badge">待确认</span>` : '';
      let remBadge = '';
      if (isToday && item.status === 'active' && canWrap) {
        const rem = toMin(item.end) - nowMin;
        const txt = rem > 0 ? `剩 ${rem >= 60 ? `${Math.floor(rem / 60)}h ${rem % 60}m` : `${rem}m`}` : '超时顺延';
        remBadge = `<span class="tl-rem-badge tabular-nums">${txt}</span>`;
      }
      const execBtn = item.status === 'done' ? ''
        : `<button type="button" class="tl-mini-btn" data-ipc="${item.status === 'active' ? 'pending' : 'start'}:${esc(item.id)}">${item.status === 'active' ? '暂停' : '执行'}</button>`;
      const snoozeBtn = item.status === 'done' ? '' : `<button type="button" class="tl-mini-btn" data-ipc="snooze:${esc(item.id)}:10">+10m</button>`;
      const doneBtn = `<button type="button" class="tl-mini-btn" data-ipc="${item.status === 'done' ? 'pending' : 'complete'}:${esc(item.id)}">${item.status === 'done' ? '恢复' : '完成'}</button>`;

      const bodyHtml = canWrap
        ? `<div class="tl-card-row1"><div class="tl-card-main"><span class="tl-card-time">${esc(item.start)}-${esc(item.end)}</span>${missedBadge}${item.project ? `<span class="tl-card-tag">${esc(item.project)}</span>` : ''}</div>${remBadge}<div class="tl-card-btns">${execBtn}${snoozeBtn}${doneBtn}</div></div>
           <div class="tl-card-title">${esc(item.title)}</div>${heightPx >= 76 && item.note ? `<div class="tl-card-note">${esc(item.note)}</div>` : ''}`
        : `<div class="tl-card-row1"><div class="tl-card-main"><span class="tl-card-time">${esc(item.start)}-${esc(item.end)}</span>${missedBadge}${item.project && node.totalCols === 1 ? `<span class="tl-card-tag">${esc(item.project)}</span>` : ''}<span class="tl-card-title">${esc(item.title)}</span></div><div class="tl-card-btns">${execBtn}${snoozeBtn}${doneBtn}</div></div>`;

      const topHandle = heightPx >= 30 ? '<div class="tl-resize-handle top" data-resize="start" title="拖动调整开始时间"></div>' : '';
      const botHandle = '<div class="tl-resize-handle bottom" data-resize="end" title="拖动拉长或缩短时长"></div>';
      html += `<div class="tl-card p-${item.priority || 'normal'} ${sCls} ${canWrap ? 'can-wrap' : ''}" data-id="${esc(item.id)}" data-start="${esc(item.start)}" data-end="${esc(item.end)}" style="top:${topPx}px;height:${heightPx}px;${leftStyle}">${topHandle}${bodyHtml}${botHandle}</div>`;
    }

    canvasEl.innerHTML = html;
    canvasEl._tlLayout = layout;
  }

  function bindHoverAndClicks(canvasEl, onIpc, onEdit, onEmptyClick, onTimeChange) {
    let drag = null;
    let suppressClick = false;

    const showGuide = (y, text, isDrag) => {
      const cur = document.getElementById('tlHoverCursor'), pill = document.getElementById('tlHoverPill');
      if (!cur || !pill) return;
      cur.style.display = 'block';
      cur.style.top = `${y}px`;
      cur.classList.toggle('is-drag-guide', Boolean(isDrag));
      pill.textContent = text;
    };

    const finishDrag = (commit) => {
      if (!drag) return;
      const d = drag;
      drag = null;
      if (canvasEl.hasPointerCapture && canvasEl.hasPointerCapture(d.pointerId)) {
        try { canvasEl.releasePointerCapture(d.pointerId); } catch (_) {}
      }
      canvasEl._tlDragging = false;
      canvasEl.classList.remove('is-dragging');
      d.card.classList.remove('is-dragging');
      const cur = document.getElementById('tlHoverCursor');
      if (cur) { cur.style.display = 'none'; cur.classList.remove('is-drag-guide'); }
      if (d.active) {
        suppressClick = true;
        setTimeout(() => { suppressClick = false; }, 60);
        if (commit && (d.curStart !== d.origStart || d.curEnd !== d.origEnd) && onTimeChange) {
          onTimeChange(d.id, fmtMin(d.curStart), fmtMin(d.curEnd));
        } else {
          d.card.style.top = d.origTop;
          d.card.style.height = d.origHeight;
          const timeEl = d.card.querySelector('.tl-card-time');
          if (timeEl) timeEl.textContent = d.origTimeText;
        }
      }
    };

    canvasEl.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('button')) return;
      const card = e.target.closest('.tl-card[data-id]');
      const layout = canvasEl._tlLayout;
      if (!card || !layout) return;
      const handle = e.target.closest('.tl-resize-handle[data-resize]');
      const mode = handle ? (handle.dataset.resize === 'start' ? 'resize-start' : 'resize-end') : 'move';
      const origStart = toMin(card.dataset.start);
      const origEnd = Math.max(origStart + 15, toMin(card.dataset.end));
      const downY = clamp(e.clientY - canvasEl.getBoundingClientRect().top, 0, layout.totalH);
      const timeEl = card.querySelector('.tl-card-time');
      drag = {
        pointerId: e.pointerId, card, id: card.dataset.id, mode, layout,
        origStart, origEnd, dur: origEnd - origStart, startClientY: e.clientY,
        offsetMin: yToMin(downY, layout) - origStart,
        origTop: card.style.top, origHeight: card.style.height,
        origTimeText: timeEl ? timeEl.textContent : '',
        curStart: origStart, curEnd: origEnd, active: mode !== 'move',
      };
      if (drag.active) {
        e.preventDefault();
        canvasEl._tlDragging = true;
        canvasEl.classList.add('is-dragging');
        card.classList.add('is-dragging');
        try { canvasEl.setPointerCapture(e.pointerId); } catch (_) {}
      }
    });

    canvasEl.addEventListener('pointermove', (e) => {
      if (!drag) return;
      if (!drag.active) {
        if (Math.abs(e.clientY - drag.startClientY) < 4) return;
        drag.active = true;
        canvasEl._tlDragging = true;
        canvasEl.classList.add('is-dragging');
        drag.card.classList.add('is-dragging');
        try { canvasEl.setPointerCapture(drag.pointerId); } catch (_) {}
      }
      const curY = clamp(e.clientY - canvasEl.getBoundingClientRect().top, 0, drag.layout.totalH);
      const step = e.altKey ? 5 : 15;
      const snap = (v) => Math.round(v / step) * step;
      let newStart = drag.origStart, newEnd = drag.origEnd;
      if (drag.mode === 'move') {
        newStart = clamp(snap(yToMin(curY, drag.layout) - drag.offsetMin), 0, Math.max(0, 1439 - drag.dur));
        newEnd = Math.min(1439, newStart + drag.dur);
      } else if (drag.mode === 'resize-end') {
        newEnd = clamp(snap(yToMin(curY, drag.layout)), newStart + 15, 1439);
      } else {
        newStart = clamp(snap(yToMin(curY, drag.layout)), 0, newEnd - 15);
      }
      drag.curStart = newStart;
      drag.curEnd = newEnd;
      const topPx = minToY(newStart, drag.layout);
      const botPx = minToY(newEnd, drag.layout);
      drag.card.style.top = `${topPx}px`;
      drag.card.style.height = `${Math.max(20, botPx - topPx)}px`;
      const timeEl = drag.card.querySelector('.tl-card-time');
      if (timeEl) timeEl.textContent = `${fmtMin(newStart)}-${fmtMin(newEnd)}`;
      showGuide(drag.mode === 'resize-end' ? botPx : topPx, `${fmtMin(newStart)}-${fmtMin(newEnd)} (${fmtDur(newEnd - newStart)})`, true);
    });

    canvasEl.addEventListener('pointerup', () => finishDrag(true));
    canvasEl.addEventListener('pointercancel', () => finishDrag(false));
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && drag && drag.active) {
        e.preventDefault();
        e.stopPropagation();
        finishDrag(false);
      }
    }, true);

    canvasEl.addEventListener('mousemove', (e) => {
      if (drag) return;
      const layout = canvasEl._tlLayout, cur = document.getElementById('tlHoverCursor');
      if (!layout || !cur) return;
      if (e.target.closest('.tl-card')) { cur.style.display = 'none'; return; }
      const rect = canvasEl.getBoundingClientRect();
      const y = clamp(e.clientY - rect.top, 0, layout.totalH);
      const mins = yToMin(y, layout);
      showGuide(y, `+ ${pad2(Math.floor(mins / 60))}:${pad2(mins % 60)}`, false);
    });
    canvasEl.addEventListener('mouseleave', () => {
      if (drag) return;
      const c = document.getElementById('tlHoverCursor'); if (c) c.style.display = 'none';
    });
    canvasEl.addEventListener('click', (e) => {
      if (suppressClick) { e.stopPropagation(); return; }
      const btn = e.target.closest('[data-ipc]');
      if (btn && btn.dataset.ipc) { e.stopPropagation(); onIpc(btn.dataset.ipc); return; }
      if (!e.target.closest('.tl-card') && onEmptyClick && canvasEl._tlLayout) {
        const y = clamp(e.clientY - canvasEl.getBoundingClientRect().top, 0, canvasEl._tlLayout.totalH);
        const snapped = clamp(Math.round(yToMin(y, canvasEl._tlLayout) / 15) * 15, 0, 23 * 60 + 30);
        const endMin = Math.min(23 * 60 + 59, snapped + 30);
        onEmptyClick(fmtMin(snapped), fmtMin(endMin));
      }
    });
    canvasEl.addEventListener('dblclick', (e) => {
      if (e.target.closest('button')) return;
      const card = e.target.closest('.tl-card[data-id]');
      if (card && onEdit) { e.stopPropagation(); onEdit(card.dataset.id); }
    });
  }

  window.SecretaryTimeline = { render, bindHoverAndClicks };
})();
