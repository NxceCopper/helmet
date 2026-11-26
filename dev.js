// ---- ตั้งค่า › นักพัฒนา: what used to live in the old control centre's advanced settings ----
// AI performance, the rear plate camera, the AI log and the risky maintenance actions.
// Needs the "developer" permission; the server checks it again on every call.
function startHelmetDev() {
    const $ = id => document.getElementById(id);
    const tabs = $('settingsTabs');
    if (!tabs) return;
    const toast = (t, k) => window.helmetToast?.(t, k);
    const api = () => window.helmetApi;

    // ---------- tabs: ทั่วไป | นักพัฒนา ----------
    const tabBtns = [$('tabGeneral'), $('tabDev')];
    const panels = [$('settingsGeneral'), $('settingsDev')];
    let loaded = false;
    function selectTab(i, focus = false) {
        tabBtns.forEach((b, j) => {
            b.setAttribute('aria-selected', String(i === j));
            b.tabIndex = i === j ? 0 : -1;
            panels[j].hidden = i !== j;
        });
        tabs.style.setProperty('--seg-index', i);
        if (focus) tabBtns[i].focus();
        if (i === 1 && !loaded) { loaded = true; load(); }
        if (i === 1) { refreshLog(); startPlatePreview(); } else stopPlatePreview();
    }
    tabBtns.forEach((b, i) => {
        b.addEventListener('click', () => selectTab(i));
        b.addEventListener('keydown', e => {
            if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
            e.preventDefault();
            selectTab(i === 0 ? 1 : 0, true);
        });
    });

    let state = null;   // { settings, hardware, models, modelsDir, presets }

    async function load() {
        try {
            state = await api().call('api/dev');
            renderPerf();
            renderPlate();
        } catch (err) {
            toast(`โหลดการตั้งค่านักพัฒนาไม่สำเร็จ · ${api().explain(err)}`, 'error');
        }
    }

    // ---------- shared: segmented radio groups ----------
    function segment(el, onPick) {
        const btns = [...el.querySelectorAll('[role=radio]')];
        const set = (value, fire) => {
            btns.forEach((b, i) => {
                const on = b.dataset.value === String(value);
                b.setAttribute('aria-checked', String(on));
                b.tabIndex = on ? 0 : -1;
                if (on) el.style.setProperty('--seg-index', i);
            });
            if (fire) onPick(value);
        };
        btns.forEach((b, i) => {
            b.addEventListener('click', () => { if (!el.classList.contains('is-locked')) set(b.dataset.value, true); });
            b.addEventListener('keydown', e => {
                if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
                e.preventDefault();
                if (el.classList.contains('is-locked')) return;
                const n = btns[(i + (e.key === 'ArrowRight' ? 1 : -1) + btns.length) % btns.length];
                set(n.dataset.value, true);
                n.focus();
            });
        });
        return set;
    }

    // ---------- AI performance (saves itself) ----------
    const perf = {
        hw: $('devHardware'), note: $('devPresetNote'), model: $('devModel'), convert: $('devConvert'),
        modelsDir: $('devModelsDir'), conf: $('devConfidence'), confOut: $('devConfidenceOut'),
        cool: $('devCooldown'), coolOut: $('devCooldownOut'), size: $('devImageSize'), sizeOut: $('devImageSizeOut'),
        saved: $('devSaved'),
    };
    const PRESET_NOTE = {
        accuracy: 'ใช้การ์ดจอ ภาพใหญ่ ตรวจทุกเฟรม: แม่นที่สุด',
        lowspec: 'ไม่ใช้การ์ดจอ ใช้ ONNX ภาพเล็กลง และข้าม 2 เฟรม: เบาเครื่องที่สุด',
        custom: 'ปรับแต่ละค่าเองด้านล่าง',
    };
    const setPreset = segment($('devPreset'), v => { applyPresetLocks(v); savePerf({ preset: v }); });
    const setRuntime = segment($('devRuntime'), v => savePerf({ runtime: v }));
    const setSkip = segment($('devSkip'), v => savePerf({ frameSkip: Number(v) }));

    function applyPresetLocks(preset) {
        const locked = preset !== 'custom';
        ['devRuntime', 'devSkip'].forEach(id => {
            $(id).classList.toggle('is-locked', locked);
            $(id).setAttribute('aria-disabled', String(locked));
        });
        perf.size.disabled = locked;
        perf.note.textContent = PRESET_NOTE[preset] || '';
    }

    function renderPerf() {
        const s = state.settings;
        const gpu = state.hardware.gpu;
        perf.hw.textContent = gpu
            ? `พบการ์ดจอ ${gpu} · แนะนำ “แม่นยำสูงสุด”`
            : `ไม่พบการ์ดจอ NVIDIA (CPU ${state.hardware.cpus || '?'} คอร์) · แนะนำ “เครื่องสเปกต่ำ”`;
        setPreset(s.preset);
        applyPresetLocks(s.preset);
        setRuntime(s.runtime);
        setSkip(s.frameSkip);
        perf.model.innerHTML = '<option value="">ยังไม่ได้เลือก</option>' + state.models
            .map(m => `<option value="${m.name}">${m.name} · ${m.mb} MB</option>`).join('');
        perf.model.value = s.model || '';
        perf.modelsDir.textContent = state.models.length
            ? `จากโฟลเดอร์ ${state.modelsDir}`
            : `ยังไม่มีไฟล์ .pt หรือ .onnx ในโฟลเดอร์ ${state.modelsDir}`;
        perf.convert.disabled = !/\.pt$/.test(s.model || '');
        perf.conf.value = Math.round(s.confidence * 100);
        perf.cool.value = s.cooldown;
        perf.size.value = s.imageSize;
        showRangeValues();
    }
    function showRangeValues() {
        perf.confOut.textContent = `${perf.conf.value}%`;
        perf.coolOut.textContent = Number(perf.cool.value) === 0 ? 'ปิด' : `${perf.cool.value} วินาที`;
        perf.sizeOut.textContent = `${perf.size.value} px`;
    }

    let savedTimer = null;
    let rangeTimer = null;
    async function savePerf(patch) {
        try {
            state = await api().call('api/dev', { method: 'PUT', body: patch });
            renderPerf();
            perf.saved.classList.add('show');
            clearTimeout(savedTimer);
            savedTimer = setTimeout(() => perf.saved.classList.remove('show'), 1600);
        } catch (err) {
            toast(`บันทึกไม่สำเร็จ · ${api().explain(err)}`, 'error');
            if (state) renderPerf();   // back to what the server has
        }
    }
    perf.model.addEventListener('change', () => savePerf({ model: perf.model.value }));
    [[perf.conf, () => ({ confidence: perf.conf.value / 100 })],
     [perf.cool, () => ({ cooldown: Number(perf.cool.value) })],
     [perf.size, () => ({ imageSize: Number(perf.size.value) })]].forEach(([el, body]) => {
        el.addEventListener('input', () => {
            showRangeValues();
            clearTimeout(rangeTimer);
            rangeTimer = setTimeout(() => savePerf(body()), 500);   // save once the slider rests
        });
    });

    // ---------- actions: convert, delete old photos, shut down, reset ----------
    const ACTION_DONE = { 'convert-onnx': 'แปลงแล้ว', 'delete-old-photos': 'ลบแล้ว', 'shutdown-ai': 'ปิดแล้ว', 'reset-data': 'รีเซ็ตแล้ว' };
    async function runAction(name, btn, extra = {}) {
        btn.disabled = true;
        try {
            const r = await api().call('api/dev/action', { method: 'POST', body: { name, ...extra } });
            toast(r.message || ACTION_DONE[name]);
            if (name === 'convert-onnx') load();
        } catch (err) {
            toast(api().explain(err), 'error');
        } finally {
            btn.disabled = false;
            if (name === 'reset-data') { $('resetConfirm').value = ''; btn.disabled = true; }
        }
    }
    perf.convert.addEventListener('click', () => runAction('convert-onnx', perf.convert));

    // risky buttons: the second tap within 4 s does it
    document.querySelectorAll('.danger-card .danger-btn:not(#resetBtn)').forEach(btn => {
        const label = btn.textContent;
        let armed = null;
        btn.addEventListener('click', () => {
            if (!armed) {
                btn.textContent = 'แตะอีกครั้งเพื่อยืนยัน';
                btn.classList.add('armed');
                armed = setTimeout(() => { armed = null; btn.textContent = label; btn.classList.remove('armed'); }, 4000);
                return;
            }
            clearTimeout(armed);
            armed = null;
            btn.textContent = label;
            btn.classList.remove('armed');
            runAction(btn.dataset.action, btn);
        });
    });
    const resetInput = $('resetConfirm');
    const resetBtn = $('resetBtn');
    resetInput.addEventListener('input', () => { resetBtn.disabled = resetInput.value.trim() !== 'รีเซ็ต'; });
    resetBtn.addEventListener('click', () => runAction('reset-data', resetBtn, { confirm: resetInput.value.trim() }));

    // ---------- AI log ----------
    const logEl = $('devLog');
    let logTimer = null;
    async function refreshLog() {
        clearTimeout(logTimer);
        if (panels[1].hidden) return;
        try {
            const d = await api().call('api/dev/log');
            const atBottom = logEl.scrollTop + logEl.clientHeight >= logEl.scrollHeight - 8;
            logEl.textContent = d.lines.length ? d.lines.join('\n') : 'ยังไม่มีข้อความ';
            if (atBottom) logEl.scrollTop = logEl.scrollHeight;   // follow new lines unless reading back
            $('devLogDesc').textContent = d.demo ? 'ข้อความทดสอบ · ตั้งไฟล์บันทึกจริงด้านล่าง' : 'ข้อความล่าสุดจากโปรแกรมตรวจจับ · อัปเดตทุก 5 วินาที';
        } catch (err) {
            logEl.textContent = api().explain(err);
        }
        logTimer = setTimeout(refreshLog, 5000);
    }
    $('devLogRefresh').addEventListener('click', refreshLog);
    $('devLogForm').addEventListener('submit', async e => {
        e.preventDefault();
        try {
            state = await api().call('api/dev', { method: 'PUT', body: { aiLog: $('devLogPath').value.trim() } });
            toast('บันทึกที่อยู่ไฟล์แล้ว');
            refreshLog();
        } catch (err) {
            toast(api().explain(err), 'error');
        }
    });

    // ---------- outside address (QR code "จากที่อื่น") ----------
    $('devShareForm').addEventListener('submit', async e => {
        e.preventDefault();
        try {
            state = await api().call('api/dev', { method: 'PUT', body: { publicUrl: $('devPublicUrl').value.trim() } });
            $('devPublicUrl').value = state.settings.publicUrl || '';
            window.helmetShare?.reload();
            toast(state.settings.publicUrl ? 'บันทึกที่อยู่แล้ว คิวอาร์โค้ดอัปเดตแล้ว' : 'ซ่อนคิวอาร์โค้ด “จากที่อื่น” แล้ว');
        } catch (err) {
            toast(api().explain(err), 'error');
        }
    });

    // ---------- rear plate camera ----------
    const pl = {
        enabled: $('plateEnabled'), form: $('plateForm'), ip: $('plateIp'), port: $('platePort'), path: $('platePath'),
        user: $('plateUser'), pass: $('platePass'), start: $('plateStart'), end: $('plateEnd'),
        test: $('plateTest'), testResult: $('plateTestResult'), error: $('plateError'), save: $('plateSave'),
        undo: $('plateUndo'), stage: $('plateStage'), img: $('plateImg'), empty: $('plateEmpty'), roiEl: $('plateRoi'),
        roiClear: $('plateRoiClear'),
    };
    let roi = null;

    function renderPlate() {
        const p = state.settings.plate;
        $('devLogPath').value = state.settings.aiLog || '';
        $('devPublicUrl').value = state.settings.publicUrl || '';
        pl.enabled.checked = !!p.enabled;
        pl.ip.value = p.ip || '';
        pl.port.value = p.port && Number(p.port) !== 554 ? p.port : '';
        pl.path.value = p.path || '';
        pl.user.value = p.username || '';
        pl.pass.value = '';
        pl.pass.placeholder = p.hasPassword ? 'ไม่เปลี่ยน' : 'ไม่มี';
        pl.start.value = p.windowStart;
        pl.end.value = p.windowEnd;
        roi = p.roi ? { ...p.roi } : null;
        drawRoi();
        pl.error.hidden = true;
        pl.form.classList.toggle('is-off', !p.enabled);
    }
    function readPlate() {
        const body = {
            enabled: pl.enabled.checked,
            ip: pl.ip.value.trim(), port: Number(pl.port.value.trim() || 554), path: pl.path.value.trim(),
            username: pl.user.value.trim(),
            windowStart: Number(pl.start.value), windowEnd: Number(pl.end.value), roi,
        };
        if (pl.pass.value) body.password = pl.pass.value;
        return body;
    }
    async function savePlate(e) {
        e?.preventDefault();
        const body = readPlate();
        pl.error.hidden = true;
        if (body.enabled && !body.ip) { pl.error.textContent = 'ใส่ที่อยู่ IP ของกล้องหลัง'; pl.error.hidden = false; pl.ip.focus(); return; }
        if (!(body.windowStart < body.windowEnd)) { pl.error.textContent = 'เวลาเริ่มต้องน้อยกว่าเวลาสิ้นสุด'; pl.error.hidden = false; pl.start.focus(); return; }
        pl.save.disabled = true;
        try {
            state = await api().call('api/dev', { method: 'PUT', body: { plate: body } });
            renderPlate();
            toast('บันทึกกล้องหลังแล้ว');
        } catch (err) {
            pl.error.textContent = api().explain(err);
            pl.error.hidden = false;
        } finally {
            pl.save.disabled = false;
            pl.pass.value = '';
        }
    }
    pl.form.addEventListener('submit', savePlate);
    pl.enabled.addEventListener('change', () => {
        pl.form.classList.toggle('is-off', !pl.enabled.checked);
        if (!pl.enabled.checked || pl.ip.value.trim()) savePlate();
        else pl.ip.focus();
    });
    pl.undo.addEventListener('click', () => { if (state) { renderPlate(); toast('คืนค่าที่บันทึกไว้แล้ว'); } });
    pl.test.addEventListener('click', async () => {
        pl.testResult.dataset.kind = 'info';
        pl.testResult.textContent = 'กำลังทดสอบ… (ทดสอบค่าที่บันทึกไว้)';
        pl.test.disabled = true;
        try {
            const r = await api().call('api/dev/test-plate', { method: 'POST', body: {} });
            pl.testResult.dataset.kind = r.ok ? 'ok' : 'error';
            pl.testResult.textContent = r.ok ? 'เชื่อมต่อได้' : r.message;
        } catch (err) {
            pl.testResult.dataset.kind = 'error';
            pl.testResult.textContent = api().explain(err);
        } finally {
            pl.test.disabled = false;
        }
    });

    // preview: a fresh frame every 2 s while the tab is open
    let previewTimer = null;
    function startPlatePreview() {
        stopPlatePreview();
        const show = () => { if (!document.hidden) pl.img.src = `api/dev/plate-frame?t=${Date.now()}`; };
        show();
        previewTimer = setInterval(show, 2000);
    }
    function stopPlatePreview() { clearInterval(previewTimer); previewTimer = null; }
    pl.img.addEventListener('load', () => { pl.empty.hidden = true; pl.img.hidden = false; });
    pl.img.addEventListener('error', () => { pl.empty.hidden = false; pl.img.hidden = true; stopPlatePreview(); });

    // draw the plate box by dragging on the preview (kept in 0–1 of the frame)
    function drawRoi() {
        pl.roiEl.hidden = !roi;
        pl.roiClear.disabled = !roi;
        if (!roi) return;
        Object.assign(pl.roiEl.style, {
            left: `${roi.x * 100}%`, top: `${roi.y * 100}%`, width: `${roi.w * 100}%`, height: `${roi.h * 100}%`,
        });
    }
    let dragFrom = null;
    const toFrac = e => {
        const r = pl.stage.getBoundingClientRect();
        return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
    };
    pl.stage.addEventListener('pointerdown', e => {
        if (e.button !== 0) return;
        dragFrom = toFrac(e);
        pl.stage.setPointerCapture(e.pointerId);
        e.preventDefault();
    });
    pl.stage.addEventListener('pointermove', e => {
        if (!dragFrom) return;
        const p = toFrac(e);
        roi = { x: Math.min(dragFrom.x, p.x), y: Math.min(dragFrom.y, p.y), w: Math.abs(p.x - dragFrom.x), h: Math.abs(p.y - dragFrom.y) };
        drawRoi();
    });
    const endDrag = () => {
        if (!dragFrom) return;
        dragFrom = null;
        if (roi && (roi.w < 0.03 || roi.h < 0.03)) roi = null;   // a tap, not a box
        drawRoi();
    };
    pl.stage.addEventListener('pointerup', endDrag);
    pl.stage.addEventListener('pointercancel', endDrag);
    pl.roiClear.addEventListener('click', () => { roi = null; drawRoi(); });

    document.addEventListener('visibilitychange', () => { if (!document.hidden && !panels[1].hidden) refreshLog(); });

    window.helmetAccess?.ready.then(() => {
        if (!window.helmetAccess.can('developer')) return;
        tabs.style.setProperty('--seg-index', 0);
    });
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startHelmetDev);
else startHelmetDev();
