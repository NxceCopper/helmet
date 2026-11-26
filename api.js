// Link between this page and the server that serves it (server.py, see API.md).
// The page lives on the control-centre computer, so every call goes to its own origin
// under /api/. Opened as a plain file, or from a host with no /api, the pages keep
// their sample data.
function startHelmetApi() {
    const sys = window.helmetSystem;
    if (!sys) return;

    const TIMEOUT = 4000;
    const POLL = { status: 5000, dashboard: 30000, evidence: 60000 };
    const RETRY = [3000, 5000, 10000, 20000, 30000]; // backoff while unreachable
    const EDIT_GRACE = 8000;

    try { localStorage.removeItem('helmet-bridge'); } catch { /* left over from the bridge version */ }

    let generation = 0;           // bumps on every restart so stale replies are dropped
    let timers = [];
    let failures = 0;
    let everLive = false;
    let unhookCommands = null;
    let lastDashboardAt = 0;
    let lastEvidenceAt = 0;
    let showingReal = false;      // real numbers on screen (vs. the built-in sample)
    const editedAt = { line: 0, place: 0 };

    // ---------- toast: one line of feedback at the bottom of the screen ----------
    const toast = document.createElement('div');
    toast.className = 'app-toast';
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');
    toast.hidden = true;
    // as a popover the toast sits in the top layer, above an open sheet too
    const popover = typeof toast.showPopover === 'function';
    if (popover) toast.setAttribute('popover', 'manual');
    document.body.appendChild(toast);
    let toastTimer = null;
    function showToast(text, kind = 'info') {
        toast.textContent = text;
        toast.dataset.kind = kind;
        toast.hidden = false;
        if (popover) { try { if (toast.matches(':popover-open')) toast.hidePopover(); toast.showPopover(); } catch { /* not in the DOM yet */ } }
        requestAnimationFrame(() => toast.classList.add('show'));
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => {
            toast.classList.remove('show');
            toastTimer = setTimeout(() => {
                toast.hidden = true;
                if (popover) { try { toast.hidePopover(); } catch { /* already hidden */ } }
            }, 300);
        }, kind === 'error' ? 6000 : 3000);
    }
    window.helmetToast = showToast;

    async function api(path, { method = 'GET', body } = {}) {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), TIMEOUT);
        try {
            const res = await fetch(path, {
                method,
                signal: ctrl.signal,
                cache: 'no-store',
                credentials: 'same-origin',
                headers: body ? { 'Content-Type': 'application/json' } : undefined,
                body: body ? JSON.stringify(body) : undefined,
            });
            if (res.status === 401) {
                // signed out (expired, or signed in elsewhere): back to the login page, then here again
                const back = location.pathname + location.search;
                location.replace(`login.html${back === '/' || back.endsWith('/dashboard.html') ? '' : `?next=${encodeURIComponent(back)}`}`);
                throw Object.assign(new Error('กรุณาเข้าสู่ระบบ'), { http: 401 });
            }
            if (res.status === 403) window.helmetAccess?.refresh();   // permissions may have changed
            if (!res.ok) {
                let msg = `HTTP ${res.status}`;
                try { const j = await res.json(); if (j && j.error) msg = j.error; } catch { /* not JSON */ }
                throw Object.assign(new Error(msg), { http: res.status });
            }
            return res.status === 204 ? null : res.json();
        } finally {
            clearTimeout(t);
        }
    }

    // Why a call failed, in words a teacher can act on
    function explain(err) {
        if (err && err.http) return err.message;
        if (err && err.name === 'AbortError') return 'เซิร์ฟเวอร์ตอบช้าเกินไป';
        return 'ติดต่อเซิร์ฟเวอร์ไม่ได้ ตรวจว่าเครื่องนี้อยู่ใน Wi-Fi ของโรงเรียน';
    }

    function backToSample() {
        if (!showingReal) return;
        showingReal = false;
        stopFeed();
        window.helmetDashboard?.showSample?.();
        window.helmetEvidence?.showSample?.();
        window.helmetView?.setSource(null);
    }

    // ---------- pulling data ----------
    const STATUS_KEYS = ['ai', 'camera', 'mode', 'schedule', 'retentionDays', 'photoCount', 'photoMB', 'overlay', 'source', 'cameraName', 'cameraId', 'plate'];
    const can = p => window.helmetAccess ? window.helmetAccess.can(p) : true;
    // skeleton loading: each group of placeholders lifts when its own data arrives
    const lift = (...groups) => groups.forEach(g => document.documentElement.classList.remove(`skel-${g}`));

    function applyStatus(st) {
        const patch = {};
        STATUS_KEYS.forEach(k => { if (st[k] !== undefined) patch[k] = st[k]; });
        sys.set({ ...patch, sample: false, link: 'live', linkError: '', linkUpdatedAt: new Date() });
        lift('status');
        // a reply that left before the user's own edit landed would undo it; trust the edit for a while
        const settled = k => Date.now() - (editedAt[k] || 0) > EDIT_GRACE;
        if (st.line && settled('line')) window.helmetView?.setLine(st.line);
        if (st.place && settled('place')) window.helmetView?.setPlace(st.place);
    }

    async function pullStatus(gen) {
        const st = await api('api/status');
        if (gen !== generation) return;
        const wasLive = sys.get().link === 'live';
        applyStatus(st || {});
        failures = 0;
        if (!wasLive) goneLive(gen, st || {});
    }

    // one request of each kind at a time: a second answer landing right after the first
    // would cut the count-up short (and doubles the load on the server)
    const inFlight = { dash: false, ev: false };

    async function pullDashboard(gen) {
        if (!can('dashboard')) { lift('dash'); return; }
        if (inFlight.dash) return;
        inFlight.dash = true;
        let d;
        try { d = await api('api/dashboard'); } catch (err) { lift('dash'); throw err; } finally { inFlight.dash = false; }
        if (gen !== generation || !d) return;
        lift('dash');   // before rendering, so the count-up plays on the real numbers
        lastDashboardAt = Date.now();
        showingReal = true;
        window.helmetDashboard?.render({ ...d, photos: d.photos ?? 0, sample: false, updatedAt: d.updatedAt ? new Date(d.updatedAt) : new Date() });
    }

    async function pullEvidence(gen) {
        if (!can('history')) { lift('ev'); return; }
        if (inFlight.ev) return;
        inFlight.ev = true;
        let d;
        try { d = await api('api/evidence?days=30'); } catch (err) { lift('ev'); throw err; } finally { inFlight.ev = false; }
        if (gen !== generation || !d) return;
        lift('ev');
        lastEvidenceAt = Date.now();
        showingReal = true;
        window.helmetEvidence?.render(Array.isArray(d) ? d : d.items || [], { sample: false });
    }

    // first good reply after being offline: hook commands, feed and line
    function goneLive(gen, st) {
        if (!everLive && unhookCommands === null) unhookCommands = sys.onCommand(sendCommand);
        everLive = true;
        startFeed(st);
        pullDashboard(gen).catch(() => {});
        pullEvidence(gen).catch(() => {});
    }

    // live view: an MJPEG `stream` plays by itself; a still `frame` is re-fetched every second
    let feedTimer = null;
    let lastFrameUrl = null;
    function stopFeed() { clearInterval(feedTimer); feedTimer = null; }
    function startFeed(st) {
        stopFeed();
        if (!can('view')) return;
        if (st.stream) { window.helmetView?.setSource(st.stream); return; }
        const frame = st.frame || 'api/frame';
        // ask for the next frame only once the current one has arrived (at most one a second),
        // so a slow link shows every frame late instead of none at all
        // the frame is downloaded once and handed over as a local copy (the server marks
        // frames no-store, so passing the URL on would download it a second time)
        let loading = false;
        const show = async () => {
            if (loading || document.hidden || sys.get().link !== 'live') return;
            loading = true;
            try {
                const res = await fetch(`${frame}${frame.includes('?') ? '&' : '?'}t=${Date.now()}`, { cache: 'no-store', credentials: 'same-origin' });
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                const url = URL.createObjectURL(await res.blob());
                if (!feedTimer) { URL.revokeObjectURL(url); return; }
                window.helmetView?.setSource(url);
                if (lastFrameUrl) setTimeout(URL.revokeObjectURL, 2000, lastFrameUrl);   // after the new one has drawn
                lastFrameUrl = url;
            } catch {
                if (feedTimer) window.helmetView?.setSource('data:,');   // no picture: the view shows "no signal"
            } finally {
                loading = false;
            }
        };
        feedTimer = setInterval(show, 1000);
        show();
    }

    // ---------- pushing actions ----------
    async function sendCommand(name, value) {
        const gen = generation;
        try {
            const st = await api('api/command', { method: 'POST', body: { name, value } });
            if (gen !== generation) return;
            if (st) applyStatus(st);
            if (name === 'retention') pullEvidence(gen).catch(() => {});
        } catch (err) {
            if (gen !== generation) return;
            showToast(`ส่งคำสั่งไม่สำเร็จ · ${explain(err)}`, 'error');
            pullStatus(gen).catch(() => {}); // put the controls back to what the system really has
        }
    }

    function sendLine(line) {
        editedAt.line = Date.now();
        if (sys.get().link !== 'live') return;
        api('api/line', { method: 'POST', body: line }).catch(err => showToast(`บันทึกเส้นนับไม่สำเร็จ · ${explain(err)}`, 'error'));
    }
    function sendPlace(place) {
        editedAt.place = Date.now();
        if (sys.get().link !== 'live') return;
        api('api/place', { method: 'POST', body: { place } }).catch(err => showToast(`บันทึกชื่อจุดไม่สำเร็จ · ${explain(err)}`, 'error'));
    }

    // ---------- the loop ----------
    function clearTimers() { timers.forEach(clearTimeout); timers = []; }
    function later(fn, ms) { timers.push(setTimeout(fn, ms)); }

    async function tick(gen) {
        if (gen !== generation) return;
        if (document.hidden) { later(() => tick(gen), POLL.status); return; }
        try {
            await pullStatus(gen);
            const now = Date.now();
            if (now - lastDashboardAt >= POLL.dashboard) pullDashboard(gen).catch(() => {});
            if (now - lastEvidenceAt >= POLL.evidence) pullEvidence(gen).catch(() => {});
            later(() => tick(gen), POLL.status);
        } catch (err) {
            if (gen !== generation) return;
            // a host without /api (404) never had a server: stay on sample data quietly
            if (!everLive && err && err.http === 404) {
                lift('status', 'dash', 'ev');
                window.helmetView?.setSource(null);
                sys.set({ link: 'sample', sample: true });
                return;
            }
            failures++;
            if (everLive) {
                // keep the last real numbers on screen, say they may be stale
                sys.set({ link: 'lost', linkError: explain(err) });
                stopFeed();
                window.helmetView?.setSource(null);
            } else {
                // never reached: stop waiting, show the sample with its badge
                lift('status', 'dash', 'ev');
                window.helmetView?.setSource(null);
                backToSample();
                sys.set({ link: 'offline', linkError: explain(err), sample: true });
            }
            later(() => tick(gen), RETRY[Math.min(failures - 1, RETRY.length - 1)]);
        }
    }

    function start() {
        generation++;
        clearTimers();
        failures = 0;
        lastDashboardAt = lastEvidenceAt = 0;
        if (!everLive) sys.set({ link: 'connecting', linkError: '' });
        tick(generation);
    }

    window.helmetView?.onLineChange(sendLine);
    window.helmetView?.onPlaceChange?.(sendPlace);
    document.addEventListener('visibilitychange', () => {
        // coming back to the tab: refresh at once instead of waiting out the timer
        if (!document.hidden) { const gen = generation; clearTimers(); tick(gen); }
    });

    // the live view's "not linked" tag goes away once the line really reaches the system
    const lineTag = document.getElementById('lineUnlinked');
    if (lineTag) sys.subscribe(st => { lineTag.hidden = st.link === 'live'; });

    window.helmetApi = {
        call: api,
        explain,
        isLive: () => sys.get().link === 'live',
        retry: start,
    };

    // start once the server has said who is here (never, if the page is blocked)
    (window.helmetAccess ? window.helmetAccess.ready : Promise.resolve()).then(start);
}
// the page scripts build their hooks on DOMContentLoaded; start after them
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startHelmetApi);
else startHelmetApi();
