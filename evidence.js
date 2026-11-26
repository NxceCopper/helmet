// ---- บันทึก: evidence photo gallery ----
// Backend hook: window.helmetEvidence.render(items) with
//   { id, time (Date|ISO), status: 'noHelmet'|'helmet', vehicleId, plate|null, riders, photo (url), plateImage? }
// The dashboard can deep-link here: document.dispatchEvent(new CustomEvent('helmet:open-evidence',
//   { detail: { status: 'noHelmet', period: 1 } }))
(function () {
    function init() {
        const page = document.getElementById('page-log');
        if (!page) return;

        const LOCALE = 'th-TH';
        const PAGE_SIZE = 24;
        const STATUS_NAMES = { noHelmet: 'ไม่สวมหมวก', helmet: 'สวมหมวก', all: 'ทั้งหมด' };
        const STATUS_LONG = { noHelmet: 'ไม่สวมหมวกกันน็อค', helmet: 'สวมหมวกกันน็อค' };
        const timeFmt = new Intl.DateTimeFormat(LOCALE, { hour: '2-digit', minute: '2-digit' });
        const dayFmt = new Intl.DateTimeFormat(LOCALE, { weekday: 'long', day: 'numeric', month: 'long' });
        const fullDateFmt = new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'short', year: 'numeric' });
        const numberFmt = new Intl.NumberFormat(LOCALE);

        const $ = id => document.getElementById(id);
        const statusControl = $('evStatus');
        const periodControl = $('evPeriod');
        const searchInput = $('evSearch');
        const downloadBtn = $('evDownload');
        const summaryEl = $('evSummary');
        const groupsEl = $('evGroups');
        const emptyEl = $('evEmpty');
        const emptyTitle = $('evEmptyTitle');
        const emptyDesc = $('evEmptyDesc');
        const clearBtn = $('evClear');
        const moreBtn = $('evMore');
        const sampleBadge = $('evSample');
        const viewer = $('evViewer');
        const viewerImg = $('evViewerImg');
        const prevBtn = $('evPrev');
        const nextBtn = $('evNext');
        const viewerBadge = $('evViewerBadge');
        const viewerTitle = $('evViewerTitle');
        const viewerFacts = $('evViewerFacts');
        const viewerPos = $('evViewerPos');
        const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

        const ICON_X = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/></svg>';
        const ICON_CHECK = '<svg viewBox="0 0 16 16" aria-hidden="true"><polyline points="3.5 8.4 6.6 11.3 12.5 5"/></svg>';
        const ICON_PEOPLE = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8" r="3.2"/><path d="M3 19c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5"/><circle cx="17" cy="9" r="2.4"/><path d="M16.5 13.6c2.6.2 4.5 2.1 4.5 4.9"/></svg>';

        let items = [];
        let isSample = false;
        let filters = { status: 'noHelmet', period: 1, query: '' };
        let filtered = [];
        let shown = PAGE_SIZE;

        // ---------- helpers ----------
        const dayKey = d => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
        const startOfDay = d => new Date(d.getFullYear(), d.getMonth(), d.getDate());
        const norm = s => String(s || '').toLowerCase().replace(/[\s-]/g, '');
        const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

        function dayLabel(d) {
            const today = startOfDay(new Date());
            const diff = Math.round((today - startOfDay(d)) / 86400000);
            if (diff === 0) return 'วันนี้';
            if (diff === 1) return 'เมื่อวาน';
            return dayFmt.format(d);
        }

        const periodText = p => (p === 1 ? 'วันนี้' : `${p} วันล่าสุด`);

        // ---------- AI confidence: a word people read plus the exact percent ----------
        function confidenceOf(v) {
            let n = Number(v);
            if (v == null || v === '' || !Number.isFinite(n)) return null;
            if (n > 1) n /= 100;
            return Math.min(1, Math.max(0, n));
        }
        function confidenceText(c) {
            if (c == null) return null;
            const pct = Math.round(c * 100);
            const level = c >= 0.85 ? 'high' : c >= 0.65 ? 'mid' : 'low';
            const word = { high: 'มั่นใจมาก', mid: 'มั่นใจ', low: 'ไม่ค่อยแน่ใจ' }[level];
            return { level, pct, word, text: `${word} (${pct}%)` };
        }

        function normalise(list) {
            return (Array.isArray(list) ? list : []).map((it, i) => ({
                id: String(it.id ?? i),
                time: it.time instanceof Date ? it.time : new Date(it.time),
                status: it.status === 'helmet' ? 'helmet' : 'noHelmet',
                vehicleId: it.vehicleId || '—',
                plate: it.plate || null,
                riders: Math.max(1, Number(it.riders) || 1),
                photo: it.photo || '',
                plateImage: it.plateImage || null,
                // how sure the AI was, 0–1 (or a percent); missing = not shown
                confidence: confidenceOf(it.confidence),
            })).filter(it => !isNaN(it.time)).sort((a, b) => b.time - a.time);
        }

        // ---------- sample data ----------
        function sampleScene(seed, status, riders, time) {
            let s = seed >>> 0;
            const r = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
            const morning = time.getHours() < 12;
            const sky = morning ? ['#8fb3d1', '#d9e4ec'] : ['#e9a86b', '#f3d5b0'];
            const bike = ['#2b2d31', '#8a1c1c', '#1f3f73', '#2f5d3a', '#5a5a5e'][Math.floor(r() * 5)];
            const shirt = ['#f2f2f2', '#3a6fb0', '#d9d4c7', '#6b4f8a'][Math.floor(r() * 4)];
            const x = 150 + Math.floor(r() * 110);
            const box = status === 'helmet' ? '#34c759' : '#ff3b30';
            const label = status === 'helmet' ? 'HELMET' : 'NO HELMET';
            const head = (hx, hy) => status === 'helmet'
                ? `<path d="M${hx - 15} ${hy + 4}a15 15 0 0 1 30 0z" fill="#f5c400"/><rect x="${hx - 15}" y="${hy + 2}" width="30" height="5" rx="2" fill="#333"/>`
                : `<circle cx="${hx}" cy="${hy}" r="12" fill="#c68f62"/><path d="M${hx - 12} ${hy - 3}a12 12 0 0 1 24 0z" fill="#2a1d14"/>`;
            const back = riders > 1
                ? `<rect x="${x - 42}" y="118" width="28" height="46" rx="10" fill="#6b7d4f"/>${head(x - 28, 104)}`
                : '';
            const stamp = `${String(time.getHours()).padStart(2, '0')}:${String(time.getMinutes()).padStart(2, '0')}`;
            const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300">
<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${sky[0]}"/><stop offset="1" stop-color="${sky[1]}"/></linearGradient></defs>
<rect width="400" height="300" fill="url(#g)"/>
<rect x="0" y="150" width="400" height="20" fill="#7d8b77"/>
<path d="M0 300L150 170h100l150 130z" fill="#4a4d52"/>
<path d="M200 178v18M200 212v24M200 254v34" stroke="#e9e3c9" stroke-width="5"/>
<rect x="24" y="70" width="10" height="90" fill="#6e6252"/><rect x="18" y="62" width="70" height="14" rx="3" fill="#c7b9a0"/>
${back}
<rect x="${x - 18}" y="112" width="34" height="56" rx="12" fill="${shirt}"/>
${head(x, 98)}
<circle cx="${x - 50}" cy="232" r="24" fill="#1c1c1e"/><circle cx="${x - 50}" cy="232" r="9" fill="#8e8e93"/>
<circle cx="${x + 52}" cy="232" r="24" fill="#1c1c1e"/><circle cx="${x + 52}" cy="232" r="9" fill="#8e8e93"/>
<path d="M${x - 62} 210h70l30-38h22l-8 46h-30l-14 14h-70z" fill="${bike}"/>
<rect x="${x + 20}" y="160" width="26" height="8" rx="3" fill="#333"/>
<rect x="${x - (riders > 1 ? 62 : 36)}" y="80" width="${riders > 1 ? 104 : 74}" height="70" fill="none" stroke="${box}" stroke-width="3" rx="3"/>
<rect x="${x - (riders > 1 ? 62 : 36)}" y="62" width="${label.length * 9 + 14}" height="18" fill="${box}" rx="2"/>
<text x="${x - (riders > 1 ? 55 : 29)}" y="75" font-family="sans-serif" font-size="12" font-weight="700" fill="#fff">${label}</text>
<rect x="290" y="12" width="98" height="22" rx="4" fill="rgba(0,0,0,.55)"/>
<text x="339" y="28" font-family="monospace" font-size="13" fill="#fff" text-anchor="middle">CAM1 ${stamp}</text>
<text x="12" y="290" font-family="sans-serif" font-size="11" fill="rgba(255,255,255,.75)">ภาพตัวอย่าง</text>
</svg>`;
            return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.replace(/\n/g, ''))}`;
        }

        function makeSample() {
            let seed = 4571;
            const rand = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
            const plates = ['1กข 2345', '2ฒณ 118', 'กท 7720', '3ขค 9061', 'นม 4412', '1ฆจ 503', 'ษส 8876', '2กร 3190'];
            const regulars = Array.from({ length: 14 }, (_, i) => ({
                id: `V-${String(400 + Math.floor(rand() * 500)).padStart(4, '0')}`,
                plate: i < 6 ? plates[i] : null,
            }));
            const now = new Date();
            const out = [];
            let n = 0;
            for (let back = 0; back < 30; back++) {
                const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - back);
                if (day.getDay() === 0 || day.getDay() === 6) continue;
                const count = back === 0 ? 6 : 3 + Math.floor(rand() * 4);
                for (let k = 0; k < count; k++) {
                    const morning = rand() < 0.62;
                    const startMin = morning ? 6 * 60 : 15 * 60 + 30;
                    const span = morning ? 180 : 120;
                    let minute = startMin + Math.floor(rand() * span);
                    const t = new Date(day.getFullYear(), day.getMonth(), day.getDate(), Math.floor(minute / 60), minute % 60, Math.floor(rand() * 60));
                    if (t > now) { // keep today's sample in the past
                        minute = 6 * 60 + Math.floor(rand() * 170);
                        t.setHours(Math.floor(minute / 60), minute % 60);
                        if (t > now) t.setTime(now.getTime() - (k + 1) * 7 * 60000);
                    }
                    const repeat = rand() < 0.35;
                    const v = repeat ? regulars[Math.floor(rand() * regulars.length)]
                        : { id: `V-${String(1000 + Math.floor(rand() * 8999)).padStart(4, '0')}`, plate: rand() < 0.22 ? plates[Math.floor(rand() * plates.length)] : null };
                    const status = rand() < 0.8 ? 'noHelmet' : 'helmet';
                    const riders = rand() < 0.3 ? 2 : 1;
                    n++;
                    const confidence = Math.round((0.5 + Math.pow(rand(), 0.45) * 0.49) * 100) / 100; // mostly high, a few doubtful
                    out.push({ id: `ev-${n}`, time: t, status, vehicleId: v.id, plate: v.plate, riders, confidence, photo: sampleScene(n * 7919, status, riders, t) });
                }
            }
            return out;
        }

        // ---------- filtering ----------
        function inPeriod(it, period) {
            const from = startOfDay(new Date());
            from.setDate(from.getDate() - (period - 1));
            return it.time >= from;
        }
        function matchesQuery(it, q) {
            if (!q) return true;
            return norm(it.vehicleId).includes(q) || norm(it.plate).includes(q);
        }
        function base(f = filters) {
            const q = norm(f.query);
            return items.filter(it => inPeriod(it, f.period) && matchesQuery(it, q));
        }
        function apply(f = filters) {
            const b = base(f);
            return f.status === 'all' ? b : b.filter(it => it.status === f.status);
        }

        // ---------- segmented controls ----------
        function setupSegmented(control, onPick) {
            const buttons = [...control.querySelectorAll('button')];
            buttons.forEach((b, i) => {
                b.addEventListener('click', () => onPick(b.dataset.value));
                b.addEventListener('keydown', e => {
                    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
                    e.preventDefault();
                    const next = buttons[(i + (e.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length];
                    onPick(next.dataset.value, true);
                });
            });
            return (value, focus = false) => buttons.forEach((b, i) => {
                const on = b.dataset.value === String(value);
                b.setAttribute('aria-checked', String(on));
                b.tabIndex = on ? 0 : -1;
                if (on) { control.style.setProperty('--seg-index', i); if (focus) b.focus(); }
            });
        }
        const syncStatus = setupSegmented(statusControl, (v, focus) => { filters.status = v; syncStatus(v, focus); refresh(); });
        const syncPeriod = setupSegmented(periodControl, (v, focus) => { filters.period = Number(v); syncPeriod(v, focus); refresh(); });

        let searchTimer = 0;
        searchInput.addEventListener('input', () => {
            clearTimeout(searchTimer);
            searchTimer = setTimeout(() => { filters.query = searchInput.value; refresh(); }, 120);
        });
        searchInput.addEventListener('keydown', e => {
            if (e.key === 'Escape' && searchInput.value) { e.preventDefault(); searchInput.value = ''; filters.query = ''; refresh(); }
        });

        // ---------- render ----------
        function cardHTML(it, index) {
            const no = it.status === 'noHelmet';
            const conf = confidenceText(it.confidence);
            const label = `${STATUS_LONG[it.status]} เวลา ${timeFmt.format(it.time)} น. รถ ${it.vehicleId}${it.plate ? ` ทะเบียน ${it.plate}` : ''} ${it.riders} คน${conf ? ` AI ${conf.text}` : ''}`;
            return `<li><button type="button" class="ev-card" data-index="${index}" aria-label="${esc(label)}">
<span class="ev-thumb"><img src="${esc(it.photo)}" alt="" loading="lazy" decoding="async" width="400" height="300">
<span class="ev-badge ${no ? 'is-none' : 'is-helmet'}">${no ? ICON_X : ICON_CHECK}${STATUS_NAMES[it.status]}</span></span>
<span class="ev-meta"><span class="ev-time">${esc(timeFmt.format(it.time))} น.</span>
<span class="ev-riders">${ICON_PEOPLE}${it.riders}</span></span>
<span class="ev-sub"><span class="ev-vehicle">รถ ${esc(it.vehicleId)}</span>${it.plate ? `<span class="ev-plate">${esc(it.plate)}</span>` : ''}</span>
${conf ? `<span class="ev-conf" data-level="${conf.level}"><span class="ev-conf-bar" aria-hidden="true"><i style="width:${conf.pct}%"></i></span>${conf.word} (${conf.pct}%)</span>` : ''}
</button></li>`;
        }

        function render() {
            const visible = filtered.slice(0, shown);
            const groups = [];
            visible.forEach((it, i) => {
                const k = dayKey(it.time);
                let g = groups[groups.length - 1];
                if (!g || g.key !== k) { g = { key: k, date: it.time, items: [] }; groups.push(g); }
                g.items.push([it, i]);
            });
            groupsEl.innerHTML = groups.map(g => {
                const dayTotal = filtered.filter(it => dayKey(it.time) === g.key).length;
                return `<section class="ev-day" aria-label="${esc(dayLabel(g.date))}">
<h2 class="ev-day-title">${esc(dayLabel(g.date))}<span class="ev-day-count">${numberFmt.format(dayTotal)} ภาพ</span></h2>
<ul class="ev-grid">${g.items.map(([it, i]) => cardHTML(it, i)).join('')}</ul></section>`;
            }).join('');
            const left = filtered.length - visible.length;
            moreBtn.hidden = left <= 0;
            moreBtn.textContent = `แสดงเพิ่ม (${numberFmt.format(left)})`;
        }

        function refresh({ keepShown = false } = {}) {
            const b = base();
            const counts = { all: b.length, noHelmet: b.filter(it => it.status === 'noHelmet').length };
            counts.helmet = counts.all - counts.noHelmet;
            statusControl.querySelectorAll('[data-count]').forEach(el => { el.textContent = numberFmt.format(counts[el.dataset.count]); });

            filtered = apply();
            if (!keepShown) shown = PAGE_SIZE;
            const empty = filtered.length === 0;
            summaryEl.textContent = items.length === 0
                ? 'ยังไม่มีภาพหลักฐาน'
                : `${STATUS_NAMES[filters.status]} ${numberFmt.format(filtered.length)} ภาพ · ${periodText(filters.period)}${filters.query.trim() ? ` · ค้นหา “${filters.query.trim()}”` : ''}`;
            downloadBtn.disabled = empty;

            emptyEl.hidden = !empty;
            groupsEl.hidden = empty;
            if (empty) {
                groupsEl.innerHTML = '';
                moreBtn.hidden = true;
                const wide = { status: 'all', period: 30, query: '' };
                const wouldShow = apply(wide).length > 0;
                if (items.length === 0) {
                    emptyTitle.textContent = 'ยังไม่มีภาพหลักฐาน';
                    emptyDesc.textContent = 'ภาพจะแสดงที่นี่เมื่อกล้องหน้าประตูบันทึกรถคันแรก';
                } else if (filters.query.trim()) {
                    emptyTitle.textContent = `ไม่พบ “${filters.query.trim()}”`;
                    emptyDesc.textContent = 'ลองพิมพ์รหัสรถหรือเลขทะเบียนให้สั้นลง หรือขยายช่วงเวลา';
                } else if (filters.status === 'noHelmet') {
                    emptyTitle.textContent = `${periodText(filters.period)}ไม่พบคนไม่สวมหมวก`;
                    emptyDesc.textContent = 'ดีมาก ทุกคนที่ผ่านประตูสวมหมวกกันน็อค';
                } else {
                    emptyTitle.textContent = 'ไม่มีภาพในช่วงนี้';
                    emptyDesc.textContent = 'ลองเปลี่ยนช่วงเวลาหรือสถานะ';
                }
                clearBtn.hidden = !wouldShow || (filters.status === 'all' && filters.period === 30 && !filters.query.trim());
            } else {
                render();
            }
        }

        moreBtn.addEventListener('click', () => {
            const firstNew = shown;
            shown += PAGE_SIZE;
            render();
            groupsEl.querySelector(`.ev-card[data-index="${firstNew}"]`)?.focus({ preventScroll: true });
        });

        clearBtn.addEventListener('click', () => {
            filters = { status: 'all', period: 30, query: '' };
            searchInput.value = '';
            syncStatus('all');
            syncPeriod(30);
            refresh();
        });

        groupsEl.addEventListener('click', e => {
            const card = e.target.closest('.ev-card');
            if (card) openViewer(Number(card.dataset.index), card);
        });

        // ---------- CSV ----------
        downloadBtn.addEventListener('click', () => {
            if (!filtered.length) return;
            const pad = n => String(n).padStart(2, '0');
            const cell = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
            const rows = [['วันที่', 'เวลา', 'สถานะ', 'รหัสรถ', 'ทะเบียน', 'จำนวนคน', 'ความมั่นใจของ AI', 'ความมั่นใจ (%)']];
            filtered.forEach(it => {
                const d = it.time;
                rows.push([`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, `${pad(d.getHours())}:${pad(d.getMinutes())}`,
                    STATUS_LONG[it.status], it.vehicleId, it.plate || '', it.riders,
                    confidenceText(it.confidence)?.word || '', it.confidence == null ? '' : Math.round(it.confidence * 100)]);
            });
            const csv = '﻿' + rows.map(r => r.map(cell).join(',')).join('\r\n');
            const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            const today = new Date();
            a.href = url;
            a.download = `helmet-evidence-${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}.csv`;
            document.body.append(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
        });

        // ---------- viewer ----------
        let viewIndex = -1;
        let returnFocus = null;

        function showItem(index) {
            viewIndex = (index + filtered.length) % filtered.length;
            const it = filtered[viewIndex];
            const no = it.status === 'noHelmet';
            viewerImg.src = it.photo;
            viewerImg.alt = `ภาพหลักฐาน ${STATUS_LONG[it.status]} รถ ${it.vehicleId}`;
            viewerBadge.className = `ev-badge ${no ? 'is-none' : 'is-helmet'}`;
            viewerBadge.innerHTML = `${no ? ICON_X : ICON_CHECK}${STATUS_NAMES[it.status]}`;
            viewerTitle.textContent = `${timeFmt.format(it.time)} น. · ${dayLabel(it.time)}`;
            const facts = [
                ['เวลา', `${timeFmt.format(it.time)} น. ${fullDateFmt.format(it.time)}`],
                ['สถานะ', STATUS_LONG[it.status]],
                ['รหัสรถ', it.vehicleId],
                ['ทะเบียน', it.plate || 'ไม่มีภาพป้ายทะเบียน'],
                ['ผู้ขับขี่และผู้ซ้อน', `${it.riders} คน`],
            ];
            const conf = confidenceText(it.confidence);
            if (conf) facts.push(['ความมั่นใจของ AI', conf.level === 'low' ? `${conf.text} · ควรตรวจด้วยตา` : conf.text]);
            viewerFacts.innerHTML = facts.map(([k, v]) => {
                const attr = k === 'ทะเบียน' && !it.plate ? ' class="is-muted"'
                    : k === 'ความมั่นใจของ AI' ? ` class="ev-conf-fact" data-level="${conf.level}"` : '';
                return `<div><dt>${esc(k)}</dt><dd${attr}>${esc(v)}</dd></div>`;
            }).join('');
            viewerPos.textContent = `${numberFmt.format(viewIndex + 1)} / ${numberFmt.format(filtered.length)}`;
            const single = filtered.length < 2;
            prevBtn.hidden = nextBtn.hidden = single;
        }

        // Point the panel's closed position a short way toward a card, so the viewer
        // grows out of (and tucks back toward) the photo that was tapped.
        const panel = viewer.querySelector('.ev-viewer-panel');
        function aimAt(el) {
            let x = 0, y = 0;
            const r = el?.getBoundingClientRect?.();
            if (r && r.width && r.bottom > 0 && r.top < innerHeight) {
                x = (r.left + r.width / 2 - innerWidth / 2) * 0.25;
                y = (r.top + r.height / 2 - innerHeight / 2) * 0.25;
            }
            panel.style.setProperty('--ev-from-x', `${Math.round(x)}px`);
            panel.style.setProperty('--ev-from-y', `${Math.round(y)}px`);
        }

        let hideTimer = 0;
        function openViewer(index, from) {
            if (!filtered.length) return;
            clearTimeout(hideTimer); // reopened mid-close: keep it, reverse from here
            const wasClosed = viewer.hidden;
            returnFocus = from || document.activeElement;
            showItem(index);
            aimAt(from && from.classList?.contains('ev-card') ? from : null);
            viewer.hidden = false;
            document.documentElement.classList.add('ev-lock');
            if (wasClosed) void panel.offsetWidth; // commit the closed pose before animating
            viewer.classList.add('is-open');
            viewer.querySelector('.ev-viewer-close').focus({ preventScroll: true });
        }

        function closeViewer() {
            if (viewer.hidden || !viewer.classList.contains('is-open')) return;
            // return to the card that is now showing this photo, if it is on screen
            const card = groupsEl.querySelector(`.ev-card[data-index="${viewIndex}"]`);
            aimAt(card);
            viewer.classList.remove('is-open');
            document.documentElement.classList.remove('ev-lock');
            const done = () => { viewer.hidden = true; };
            clearTimeout(hideTimer);
            if (reduceMotion.matches) done(); else hideTimer = setTimeout(done, 220);
            (card || returnFocus)?.focus?.({ preventScroll: false });
        }

        // a short directional nudge on the photo so prev/next reads as moving through a roll
        let nudge = null;
        function nudgeImage(d) {
            if (reduceMotion.matches || !viewerImg.animate) return;
            nudge?.cancel();
            nudge = viewerImg.animate(
                [{ transform: `translateX(${d * 24}px)`, opacity: 0.4 }, { transform: 'none', opacity: 1 }],
                { duration: 220, easing: 'cubic-bezier(0.2, 0, 0, 1)' });
        }

        const step = d => {
            if (filtered.length < 2) return;
            showItem(viewIndex + d);
            nudgeImage(d);
            if (viewIndex >= shown) { shown = Math.ceil((viewIndex + 1) / PAGE_SIZE) * PAGE_SIZE; render(); }
        };
        prevBtn.addEventListener('click', () => step(-1));
        nextBtn.addEventListener('click', () => step(1));
        viewer.addEventListener('click', e => { if (e.target.closest('[data-close]')) closeViewer(); });

        document.addEventListener('keydown', e => {
            if (viewer.hidden || !viewer.classList.contains('is-open')) return; // closed or closing
            if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); closeViewer(); }
            else if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); }
            else if (e.key === 'ArrowRight') { e.preventDefault(); step(1); }
            else if (e.key === 'Tab') {
                const focusables = [...viewer.querySelectorAll('button:not([hidden])')].filter(b => b.offsetParent !== null);
                if (!focusables.length) return;
                const first = focusables[0], last = focusables[focusables.length - 1];
                if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
                else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
                else if (!viewer.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
            }
        }, true);

        // swipe between photos on touch
        const media = viewer.querySelector('.ev-viewer-media');
        let swipe = null;
        media.addEventListener('pointerdown', e => {
            if (e.pointerType === 'mouse' || e.target.closest('button')) return;
            swipe = { x: e.clientX, y: e.clientY, id: e.pointerId };
        });
        media.addEventListener('pointerup', e => {
            if (!swipe || e.pointerId !== swipe.id) return;
            const dx = e.clientX - swipe.x, dy = e.clientY - swipe.y;
            swipe = null;
            if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) step(dx < 0 ? 1 : -1);
        });
        media.addEventListener('pointercancel', () => { swipe = null; });

        // ---------- deep link from the dashboard ----------
        document.addEventListener('helmet:open-evidence', e => {
            const d = e.detail || {};
            if (d.status && ['noHelmet', 'helmet', 'all'].includes(d.status)) { filters.status = d.status; syncStatus(d.status); }
            if ([1, 7, 30].includes(Number(d.period))) { filters.period = Number(d.period); syncPeriod(filters.period); }
            if (typeof d.query === 'string') { filters.query = d.query; searchInput.value = d.query; }
            refresh();
        });

        // ---------- public hook ----------
        function renderItems(list, { sample = false } = {}) {
            items = normalise(list);
            isSample = sample;
            sampleBadge.hidden = !isSample;
            refresh();
            if (isSample) {
                window.helmetSystem?.set?.({ photoCount: items.length, photoMB: Math.round(items.length * 0.35 * 10) / 10 });
            }
        }

        window.helmetEvidence = {
            render: renderItems,
            showSample: () => renderItems(makeSample(), { sample: true }),
            open(id) {
                let i = filtered.findIndex(it => it.id === String(id));
                if (i < 0) {
                    filters = { status: 'all', period: 30, query: '' };
                    searchInput.value = '';
                    syncStatus('all'); syncPeriod(30); refresh();
                    i = filtered.findIndex(it => it.id === String(id));
                }
                if (i >= 0) openViewer(i);
            },
        };

        syncStatus(filters.status);
        syncPeriod(filters.period);
        renderItems(makeSample(), { sample: true });
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
})();
