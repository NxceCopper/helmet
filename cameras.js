// ---- ตั้งค่า › กล้อง: the IP cameras the server watches ----
// With the server (api.js live): /api/cameras. Opened without one: kept in this browser
// as sample data (passwords are never stored in the browser).
function startHelmetCameras() {
    const $ = id => document.getElementById(id);
    const list = $('camsList');
    if (!list) return;
    const sys = window.helmetSystem;
    const toast = (t, k) => window.helmetToast?.(t, k);

    const STORE_KEY = 'helmet-cameras';
    const DEFAULT_PORT = 554;
    const REFRESH = 15000;

    const els = {
        empty: $('camsEmpty'), add: $('camsAdd'), desc: $('camsDesc'),
        sheet: $('camSheet'), form: $('camForm'), title: $('camSheetTitle'),
        cancel: $('camSheetCancel'), save: $('camSheetSave'),
        name: $('cfName'), location: $('cfLocation'), ip: $('cfIp'), ipError: $('cfIpError'),
        more: $('cfMore'), port: $('cfPort'), path: $('cfPath'), user: $('cfUser'), pass: $('cfPass'),
        url: $('cfUrl'), enabled: $('cfEnabled'),
        test: $('cfTest'), testResult: $('cfTestResult'), del: $('cfDelete'),
    };

    let cameras = [];
    let editing = null;          // camera being edited, or null when adding
    let deleteArmed = false;
    let deleteTimer = null;
    let refreshTimer = null;

    const live = () => !!window.helmetApi?.isLive();
    const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    // ---------- storage ----------
    function loadLocal() {
        try { const v = JSON.parse(localStorage.getItem(STORE_KEY) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
    }
    function saveLocal() {
        // keep everything but the password; the browser is no place for it
        const safe = cameras.map(({ password, ...c }) => c);
        try { localStorage.setItem(STORE_KEY, JSON.stringify(safe)); } catch { /* private mode */ }
    }

    const canConfig = () => !window.helmetAccess || window.helmetAccess.can('config');

    async function refresh() {
        if (!canConfig()) { cameras = []; syncLiveView(); return; }  // the list (IPs, logins) is config only
        if (live()) {
            try {
                const d = await window.helmetApi.call('api/cameras');
                cameras = Array.isArray(d) ? d : d.items || [];
            } catch (err) {
                toast(`โหลดรายการกล้องไม่สำเร็จ · ${window.helmetApi.explain(err)}`, 'error');
            }
        } else {
            cameras = loadLocal();
        }
        render();
    }

    // ---------- live view: its place label is the location of the camera in use ----------
    const activeCam = () => cameras.find(c => c.enabled !== false) || null;
    const camSub = document.getElementById('camSub');
    function syncLiveView() {
        const cam = activeCam();
        if (camSub && !canConfig()) {
            const name = sys?.get().cameraName;
            camSub.textContent = name || 'กล้องหน้าประตู';
        } else if (camSub) {
            camSub.textContent = cam
                ? `${cam.name} · ${addr(cam)}`
                : cameras.length ? 'ปิดกล้องทุกตัวอยู่ · เปิดได้ในหน้าตั้งค่า' : 'ยังไม่ได้เพิ่มกล้อง · เพิ่มได้ในหน้าตั้งค่า';
        }
        if (cam && !live()) window.helmetView?.setPlace?.(cam.location || cam.name);
    }
    window.helmetView?.onPlaceChange?.(place => {
        const cam = activeCam();
        if (!cam) return;
        if (live()) {
            // api.js saves it to the server; show the new location here once it has landed
            setTimeout(refresh, 1200);
        } else {
            cam.location = place;
            saveLocal();
            render();
        }
    });

    // ---------- list ----------
    const STATUS = {
        online: { state: 'running', text: 'ออนไลน์' },
        offline: { state: 'lost', text: 'ติดต่อกล้องไม่ได้' },
        connecting: { state: 'waiting', text: 'กำลังเชื่อมต่อ…' },
        disabled: { state: 'off', text: 'ปิดอยู่' },
        unknown: { state: 'off', text: 'ยังไม่ได้ทดสอบ' },
    };
    function statusOf(c) {
        if (c.enabled === false) return STATUS.disabled;
        return STATUS[c.status] || STATUS.unknown;
    }
    const addr = c => `${c.ip}${c.port && Number(c.port) !== DEFAULT_PORT ? `:${c.port}` : ''}`;

    function render() {
        list.innerHTML = cameras.map(c => {
            const st = statusOf(c);
            return `<li><button type="button" class="cams-row" data-id="${esc(c.id)}" data-state="${st.state}">
<span class="status-light" aria-hidden="true"></span>
<span class="cams-text"><span class="cams-name">${esc(c.name)}</span><span class="cams-sub">${c.location ? `${esc(c.location)} · ` : ''}<span class="cams-ip">${esc(addr(c))}</span> · ${st.text}</span></span>
<svg class="cams-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>
</button></li>`;
        }).join('');
        syncLiveView();
        els.empty.hidden = cameras.length > 0;
        list.hidden = cameras.length === 0;
        const on = cameras.filter(c => c.enabled !== false).length;
        els.desc.textContent = cameras.length
            ? `ใช้ตรวจจับ ${on} จาก ${cameras.length} ตัว${live() ? '' : ' · บันทึกไว้ในเครื่องนี้เท่านั้นจนกว่าจะเปิดผ่านเซิร์ฟเวอร์'}`
            : 'กล้อง IP ที่ระบบใช้ตรวจจับ';
    }

    list.addEventListener('click', e => {
        const row = e.target.closest('.cams-row');
        if (row) openSheet(cameras.find(c => String(c.id) === row.dataset.id) || null, row);
    });
    els.add.addEventListener('click', () => openSheet(null, els.add));

    // ---------- validation ----------
    const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
    const HOST = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/i;

    function readForm() {
        const port = els.port.value.trim();
        let path = els.path.value.trim();
        if (path && !path.startsWith('/')) path = '/' + path;
        return {
            name: els.name.value.trim(),
            location: els.location.value.trim(),
            ip: els.ip.value.trim(),
            port: port ? Number(port) : DEFAULT_PORT,
            path,
            username: els.user.value.trim(),
            password: els.pass.value,
            enabled: els.enabled.checked,
        };
    }

    function problems(c) {
        const out = {};
        if (!c.name) out.name = 'ใส่ชื่อกล้อง';
        if (!c.ip) out.ip = 'ใส่ที่อยู่ IP ของกล้อง';
        else if (/^\d+(\.\d+)*$/.test(c.ip) ? !IPV4.test(c.ip) : !HOST.test(c.ip)) out.ip = 'ที่อยู่ IP ไม่ถูกต้อง ตัวอย่าง: 192.168.1.64';
        if (!Number.isInteger(c.port) || c.port < 1 || c.port > 65535) out.port = 'พอร์ตต้องเป็นตัวเลข 1–65535';
        const dup = cameras.find(o => o !== editing && o.ip === c.ip && Number(o.port || DEFAULT_PORT) === c.port && (o.path || '') === c.path);
        if (!out.ip && dup) out.ip = `กล้องนี้มีอยู่แล้ว (${dup.name})`;
        return out;
    }

    function showProblems(p) {
        const ipMsg = p.ip || p.port || '';
        els.ipError.textContent = ipMsg;
        els.ipError.hidden = !ipMsg;
        els.name.setAttribute('aria-invalid', String(!!p.name));
        els.ip.setAttribute('aria-invalid', String(!!p.ip));
        els.port.setAttribute('aria-invalid', String(!!p.port));
        if (p.port) els.more.open = true;
    }

    // what the server will open, for whoever sets the camera up (password hidden)
    function renderUrl() {
        const c = readForm();
        if (!c.ip) { els.url.textContent = ''; return; }
        const who = c.username ? `${c.username}${c.password || editing?.hasPassword ? ':••••' : ''}@` : '';
        els.url.textContent = `rtsp://${who}${c.ip}:${c.port || DEFAULT_PORT}${c.path}`;
    }

    // ---------- sheet ----------
    let returnFocus = null;
    function openSheet(cam, from) {
        editing = cam;
        returnFocus = from;
        els.title.textContent = cam ? 'แก้ไขกล้อง' : 'เพิ่มกล้อง';
        els.name.value = cam?.name || '';
        els.location.value = cam?.location || '';
        els.ip.value = cam?.ip || '';
        els.port.value = cam && Number(cam.port) !== DEFAULT_PORT ? cam.port : '';
        els.path.value = cam?.path || '';
        els.user.value = cam?.username || '';
        els.pass.value = '';
        els.pass.placeholder = cam?.hasPassword ? 'ไม่เปลี่ยน' : 'ไม่มี';
        els.enabled.checked = cam ? cam.enabled !== false : true;
        els.more.open = !!(cam && (cam.path || cam.username || Number(cam.port) !== DEFAULT_PORT));
        els.del.hidden = !cam;
        els.testResult.textContent = '';
        delete els.testResult.dataset.kind;
        disarmDelete();
        showProblems({});
        renderUrl();
        els.sheet.showModal();
        els.sheet.classList.add('is-open');
        if (!cam) els.name.focus();
        else els.cancel.focus();
    }

    function closeSheet() {
        els.sheet.classList.remove('is-open');
        els.sheet.close();
    }
    els.sheet.addEventListener('close', () => {
        els.sheet.classList.remove('is-open');
        disarmDelete();
        if (returnFocus && document.contains(returnFocus)) returnFocus.focus();
    });
    els.cancel.addEventListener('click', closeSheet);
    // tap outside the panel closes it, like a popover
    els.sheet.addEventListener('click', e => { if (e.target === els.sheet) closeSheet(); });

    [els.name, els.location, els.ip, els.port, els.path, els.user, els.pass].forEach(inp =>
        inp.addEventListener('input', () => {
            renderUrl();
            if (inp.getAttribute('aria-invalid') === 'true') showProblems(problems(readForm()));
        }));

    els.form.addEventListener('submit', async e => {
        e.preventDefault();
        const c = readForm();
        const p = problems(c);
        showProblems(p);
        if (Object.keys(p).length) { (p.name ? els.name : p.ip ? els.ip : els.port).focus(); return; }

        const body = { ...c };
        if (!body.password) delete body.password;   // empty = keep the saved one
        els.save.disabled = true;
        try {
            if (live()) {
                const api = window.helmetApi;
                if (editing) await api.call(`api/cameras/${encodeURIComponent(editing.id)}`, { method: 'PUT', body });
                else await api.call('api/cameras', { method: 'POST', body });
                await refresh();
            } else {
                const { password, ...rest } = body;
                // passwords only ever go to the server, so none is kept here
                if (editing) Object.assign(editing, rest, { hasPassword: false });
                else cameras.push({ id: `cam-${Date.now().toString(36)}`, status: 'unknown', ...rest, hasPassword: false });
                saveLocal();
                render();
            }
            closeSheet();
            toast(editing ? `บันทึก “${c.name}” แล้ว` : `เพิ่ม “${c.name}” แล้ว`);
        } catch (err) {
            toast(`บันทึกไม่สำเร็จ · ${window.helmetApi?.explain(err) || ''}`, 'error');
        } finally {
            els.save.disabled = false;
        }
    });

    // ---------- test ----------
    els.test.addEventListener('click', async () => {
        const c = readForm();
        const p = problems(c);
        delete p.name;
        showProblems(p);
        if (p.ip || p.port) { els.ip.focus(); return; }
        const res = els.testResult;
        if (!live()) {
            res.dataset.kind = 'info';
            res.textContent = 'ทดสอบได้เมื่อเปิดหน้านี้ผ่านเซิร์ฟเวอร์ของระบบ';
            return;
        }
        els.test.disabled = true;
        res.dataset.kind = 'info';
        res.textContent = 'กำลังทดสอบ…';
        try {
            const body = { ...c, id: editing?.id };
            if (!body.password) delete body.password;
            const r = await window.helmetApi.call('api/cameras/test', { method: 'POST', body });
            res.dataset.kind = r && r.ok ? 'ok' : 'error';
            res.textContent = r && r.ok
                ? `เชื่อมต่อได้${r.resolution ? ` · ภาพ ${r.resolution}` : ''}`
                : (r && r.message) || 'เชื่อมต่อกล้องไม่ได้';
        } catch (err) {
            res.dataset.kind = 'error';
            res.textContent = window.helmetApi.explain(err);
        } finally {
            els.test.disabled = false;
        }
    });

    // ---------- delete: second tap confirms ----------
    function disarmDelete() {
        deleteArmed = false;
        clearTimeout(deleteTimer);
        els.del.textContent = 'ลบกล้องนี้';
        els.del.classList.remove('armed');
    }
    els.del.addEventListener('click', async () => {
        if (!editing) return;
        if (!deleteArmed) {
            deleteArmed = true;
            els.del.textContent = `แตะอีกครั้งเพื่อลบ “${editing.name}”`;
            els.del.classList.add('armed');
            deleteTimer = setTimeout(disarmDelete, 4000);
            return;
        }
        const gone = editing;
        try {
            if (live()) {
                await window.helmetApi.call(`api/cameras/${encodeURIComponent(gone.id)}`, { method: 'DELETE' });
                await refresh();
            } else {
                cameras = cameras.filter(c => c !== gone);
                saveLocal();
                render();
            }
            returnFocus = els.add;
            closeSheet();
            toast(`ลบ “${gone.name}” แล้ว`);
        } catch (err) {
            disarmDelete();
            toast(`ลบไม่สำเร็จ · ${window.helmetApi?.explain(err) || ''}`, 'error');
        }
    });

    // ---------- keep in step with the server ----------
    let lastLink = null;
    sys?.subscribe(st => {
        if (!canConfig()) syncLiveView();
        if (st.link === lastLink) return;
        const wasLive = lastLink === 'live';
        lastLink = st.link;
        if (st.link === 'live' || wasLive || st.link === 'sample' || st.link === 'offline') refresh();
    });
    function schedule() {
        clearTimeout(refreshTimer);
        refreshTimer = setTimeout(() => {
            const onSettings = document.getElementById('page-settings')?.classList.contains('active');
            if (live() && !document.hidden && onSettings && !els.sheet.open) refresh().finally(schedule);
            else schedule();
        }, REFRESH);
    }
    schedule();
    (window.helmetAccess ? window.helmetAccess.ready : Promise.resolve()).then(refresh);
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startHelmetCameras);
else startHelmetCameras();
