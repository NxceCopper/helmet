// ตั้งค่า page: AI on/off, work mode, schedule windows, photo retention.
// Everything reads from and writes to window.helmetSystem (system.js).
document.addEventListener('DOMContentLoaded', () => {
    const sys = window.helmetSystem;
    const aiCard = document.querySelector('.ai-card');
    if (!sys || !aiCard) return;

    const aiStateText = document.getElementById('aiStateText');
    const aiAction = document.getElementById('aiAction');
    const modeControl = document.getElementById('modeControl');
    const modeButtons = [...modeControl.querySelectorAll('button')];
    const modeDesc = document.getElementById('modeDesc');
    const scheduleBlock = document.getElementById('scheduleBlock');
    const savedNote = document.getElementById('scheduleSaved');
    const retainMinus = document.getElementById('retainMinus');
    const retainPlus = document.getElementById('retainPlus');
    const retainValue = document.getElementById('retainValue');
    const retainDesc = document.getElementById('retainDesc');
    const numberFmt = new Intl.NumberFormat('th-TH');
    const mbFmt = new Intl.NumberFormat('th-TH', { maximumFractionDigits: 1 });

    // ---- AI on/off ----
    let currentAction = null;
    aiAction.addEventListener('click', () => { if (currentAction) sys.command(currentAction.command); });

    // ---- Work mode (segmented radio group) ----
    function setMode(value, focus = false) {
        if (sys.get().mode !== value) sys.command('mode', value);
        if (focus) modeButtons.find(b => b.dataset.value === value)?.focus();
    }
    modeButtons.forEach((b, i) => {
        b.addEventListener('click', () => setMode(b.dataset.value));
        b.addEventListener('keydown', e => {
            if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
            e.preventDefault();
            const next = modeButtons[(i + (e.key === 'ArrowRight' ? 1 : -1) + modeButtons.length) % modeButtons.length];
            setMode(next.dataset.value, true);
        });
    });

    // ---- Schedule: wrap rows so the block can collapse smoothly (0fr → 1fr) ----
    const inner = document.createElement('div');
    inner.className = 'schedule-inner';
    while (scheduleBlock.firstChild) inner.appendChild(scheduleBlock.firstChild);
    scheduleBlock.appendChild(inner);

    const rows = [
        { key: 'morning', start: document.getElementById('morningStart'), end: document.getElementById('morningEnd') },
        { key: 'evening', start: document.getElementById('eveningStart'), end: document.getElementById('eveningEnd') },
    ];
    rows.forEach(r => {
        const err = document.createElement('p');
        err.className = 'schedule-error';
        err.id = `${r.key}Error`;
        err.hidden = true;
        err.textContent = 'เวลาสิ้นสุดต้องหลังเวลาเริ่ม';
        r.start.closest('.schedule-row').after(err);
        r.err = err;
        r.start.setAttribute('aria-describedby', err.id);
        r.end.setAttribute('aria-describedby', err.id);
    });

    let savedTimer = 0;
    function flashSaved() {
        savedNote.classList.add('show');
        clearTimeout(savedTimer);
        savedTimer = setTimeout(() => savedNote.classList.remove('show'), 1600);
    }

    const toMin = t => { const [h, m] = String(t).split(':').map(Number); return h * 60 + (m || 0); };
    function onScheduleChange() {
        let valid = true;
        rows.forEach(r => {
            const ok = r.start.value && r.end.value && toMin(r.end.value) > toMin(r.start.value);
            r.err.hidden = ok;
            r.start.setAttribute('aria-invalid', String(!ok));
            r.end.setAttribute('aria-invalid', String(!ok));
            if (!ok) valid = false;
        });
        if (!valid) return;
        sys.command('schedule', Object.fromEntries(rows.map(r => [r.key, [r.start.value, r.end.value]])));
        flashSaved();
    }
    rows.forEach(r => [r.start, r.end].forEach(input => input.addEventListener('change', onScheduleChange)));

    // ---- Photo retention stepper ----
    const STEPS = [0, 7, 14, 30, 60, 90, 180, 365];
    const nearestStep = n => STEPS.reduce((best, s) => (Math.abs(s - n) < Math.abs(best - n) ? s : best), STEPS[0]);
    function stepBy(dir) {
        const i = STEPS.indexOf(nearestStep(sys.get().retentionDays));
        const next = STEPS[Math.min(STEPS.length - 1, Math.max(0, i + dir))];
        if (next !== sys.get().retentionDays) sys.command('retention', next);
    }
    retainMinus.addEventListener('click', () => stepBy(-1));
    retainPlus.addEventListener('click', () => stepBy(1));

    // ---- Render from state ----
    function render(s) {
        const v = sys.view(s);
        aiCard.dataset.state = v.key;
        aiStateText.textContent = `${v.title} · ${v.desc}`;
        currentAction = v.action;
        aiAction.hidden = !v.action;
        if (v.action) {
            aiAction.textContent = v.action.label;
            aiAction.classList.toggle('cam-btn-primary', !!v.action.primary);
        }

        const modeIndex = Math.max(0, modeButtons.findIndex(b => b.dataset.value === s.mode));
        modeButtons.forEach((b, i) => {
            const on = i === modeIndex;
            b.setAttribute('aria-checked', String(on));
            b.tabIndex = on ? 0 : -1;
        });
        modeControl.style.setProperty('--seg-index', modeIndex);
        modeDesc.textContent = s.mode === 'schedule'
            ? 'AI ทำงานเองในช่วงเวลาด้านล่าง และพักนอกช่วงเวลา'
            : 'เริ่มและพักการตรวจด้วยปุ่มด้านบน';

        const open = s.mode === 'schedule';
        scheduleBlock.classList.toggle('open', open);
        inner.inert = !open;
        rows.forEach(r => {
            // don't overwrite a field the person is editing or has left invalid
            if (document.activeElement !== r.start && r.err.hidden) r.start.value = s.schedule[r.key][0];
            if (document.activeElement !== r.end && r.err.hidden) r.end.value = s.schedule[r.key][1];
        });

        const days = nearestStep(s.retentionDays);
        retainValue.textContent = days === 0 ? 'เก็บตลอด' : `${numberFmt.format(days)} วัน`;
        retainMinus.disabled = days === STEPS[0];
        retainPlus.disabled = days === STEPS[STEPS.length - 1];
        const rule = days === 0
            ? 'เก็บภาพไว้ตลอด ระวังพื้นที่เต็ม'
            : 'ภาพเก่ากว่านี้จะถูกลบวันละครั้ง สถิติยังอยู่ครบ';
        retainDesc.textContent = s.photoCount > 0
            ? `ตอนนี้มีภาพ ${numberFmt.format(s.photoCount)} ภาพ (${mbFmt.format(s.photoMB)} MB) · ${rule}`
            : rule;

    }

    sys.subscribe(render);
});
