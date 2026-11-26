// Shared system state for every page: AI on/off, camera link, work mode, schedule,
// photo retention, live-view overlay. Pages read it with get()/subscribe() and change
// it with command(). Until a backend calls onCommand(), commands apply locally
// (sample mode) so the interface stays usable.
//
// Backend hook (api.js does this when the page is served by server.py):
//   helmetSystem.set({ ai: 'running', camera: 'connected', ... })   // push real state
//   helmetSystem.onCommand((name, value) => { ... })                  // receive user actions
//     names: 'start', 'pause', 'mode', 'schedule', 'retention', 'overlay'
(function () {
    const listeners = new Set();
    const commandHandlers = new Set();

    let state = {
        sample: true,
        ai: 'running',            // running | paused | stopped
        camera: 'connected',      // connected | reconnecting | offline
        mode: 'manual',           // manual | schedule
        schedule: {
            morning: ['06:00', '09:00'],
            evening: ['15:30', '17:30'],
        },
        retentionDays: 30,        // 0 = keep forever
        photoCount: 0,
        photoMB: 0,
        source: 'กล้องหน้าประตู',
        overlay: true,            // draw AI boxes on the live view
        // link to the server this page came from, kept by api.js:
        // sample (no server) | connecting | live | offline (never reached) | lost (was live)
        link: 'sample',
        linkError: '',
        linkUpdatedAt: null,
    };

    const toMin = t => { const [h, m] = String(t).split(':').map(Number); return h * 60 + (m || 0); };
    const fmt = m => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

    // Is now inside a schedule window? If not, when does the next one start?
    function scheduleInfo(s = state, now = new Date()) {
        const cur = now.getHours() * 60 + now.getMinutes();
        const windows = [s.schedule.morning, s.schedule.evening]
            .map(([a, b]) => [toMin(a), toMin(b)])
            .filter(([a, b]) => b > a)
            .sort((x, y) => x[0] - y[0]);
        const active = windows.find(([a, b]) => cur >= a && cur < b);
        if (active) return { inWindow: true, endsAt: fmt(active[1]) };
        const next = windows.find(([a]) => a > cur) || windows[0];
        return { inWindow: false, nextAt: next ? fmt(next[0]) : null, tomorrow: next ? next[0] <= cur : false };
    }

    // One wording for every page (dashboard status card, settings, live view).
    // key: running | waiting | paused | lost
    function view(s = state) {
        const modeText = s.mode === 'schedule' ? 'ทำงานตามเวลา' : 'ควบคุมเอง';
        if (s.link === 'lost') {
            return {
                key: 'lost',
                title: 'ติดต่อระบบตรวจจับไม่ได้',
                desc: 'ตัวเลขที่เห็นอาจไม่ใช่ล่าสุด กำลังลองเชื่อมต่อใหม่ ตรวจว่าเครื่องนี้อยู่ใน Wi-Fi ของโรงเรียน',
                action: null,
            };
        }
        if (s.camera !== 'connected') {
            return {
                key: 'lost',
                title: s.camera === 'reconnecting' ? 'กำลังเชื่อมต่อกล้องใหม่' : 'กล้องขาดการเชื่อมต่อ',
                desc: 'ตัวเลขจะไม่เพิ่มจนกว่ากล้องจะกลับมา ตรวจสายและไฟของกล้อง',
                action: null,
            };
        }
        if (s.ai === 'running') {
            return {
                key: 'running',
                title: 'กำลังตรวจจับ',
                desc: s.mode === 'schedule'
                    ? `ตรวจทุกคันที่ผ่านประตู · ${modeText} ถึง ${scheduleInfo(s).endsAt || '—'} น.`
                    : `ตรวจทุกคันที่ผ่านประตู · ${modeText}`,
                action: { command: 'pause', label: 'พักการตรวจ', primary: false },
            };
        }
        if (s.mode === 'schedule') {
            const info = scheduleInfo(s);
            return {
                key: 'waiting',
                title: 'รอรอบถัดไป',
                desc: info.nextAt
                    ? `จะเริ่มตรวจเอง${info.tomorrow ? 'พรุ่งนี้' : ''} ${info.nextAt} น.`
                    : 'ยังไม่ได้ตั้งเวลา',
                action: { command: 'start', label: 'เริ่มตอนนี้', primary: true },
            };
        }
        return {
            key: 'paused',
            title: 'พักการตรวจอยู่',
            desc: 'ตัวเลขจะไม่เพิ่มจนกว่าจะเริ่มการตรวจอีกครั้ง',
            action: { command: 'start', label: 'เริ่มการตรวจ', primary: true },
        };
    }

    function emit() { listeners.forEach(fn => { try { fn(state); } catch (e) { console.error(e); } }); }

    function set(partial) {
        state = { ...state, ...partial, schedule: { ...state.schedule, ...(partial.schedule || {}) } };
        emit();
    }

    // Local effect of each command, used while no backend is attached
    function applyLocally(name, value) {
        switch (name) {
            case 'start': set({ ai: 'running' }); break;
            case 'pause': set({ ai: 'paused' }); break;
            case 'mode': {
                const mode = value === 'schedule' ? 'schedule' : 'manual';
                const ai = mode === 'schedule' ? (scheduleInfo({ ...state, mode }).inWindow ? 'running' : 'paused') : state.ai;
                set({ mode, ai });
                break;
            }
            case 'schedule': set({ schedule: value }); break;
            case 'retention': set({ retentionDays: Math.max(0, Math.round(value)) }); break;
            case 'overlay': set({ overlay: !!value }); break;
        }
    }

    function command(name, value) {
        if (commandHandlers.size) commandHandlers.forEach(fn => fn(name, value));
        else applyLocally(name, value);
    }

    window.helmetSystem = {
        get: () => state,
        set,
        subscribe(fn) { listeners.add(fn); fn(state); return () => listeners.delete(fn); },
        command,
        onCommand(fn) { commandHandlers.add(fn); return () => commandHandlers.delete(fn); },
        view,
        scheduleInfo,
    };
})();
