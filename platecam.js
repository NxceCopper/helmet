// ---- ภาพสด: the rear plate camera, shown beside the main camera ----
// Appears whenever the rear camera is switched on (Settings › นักพัฒนา). Frames are
// fetched once a second, only while the live view page is open and the tab is visible.
function startHelmetPlateCam() {
    const $ = id => document.getElementById(id);
    const card = $('plateCard');
    const sys = window.helmetSystem;
    if (!card || !sys) return;
    const img = $('plateCamImg');
    const empty = $('plateCamEmpty');
    const status = $('plateCamStatus');
    const statusText = $('plateCamStatusText');
    const roiEl = $('plateCamRoi');
    const sub = $('plateCamSub');
    const page = $('page-view');
    const stage = $('plateCamStage');

    let plate = null;
    let timer = null;
    let live = false;

    function setLive(on) {
        live = on;
        const waiting = !on && stage.classList.contains('is-waiting');
        status.dataset.state = on ? 'live' : waiting ? 'loading' : 'offline';
        statusText.textContent = on ? 'สด' : waiting ? 'กำลังโหลด' : 'ไม่มีสัญญาณ';
        empty.hidden = on;
        img.hidden = !on;
    }

    const onPage = () => page.classList.contains('active') && !document.hidden;
    function tick() {
        if (!plate?.enabled || !onPage()) return;
        // the next frame is asked for only after this one arrives, so a slow link never piles up
        const next = new Image();
        next.onload = () => { img.src = next.src; stage.classList.remove('is-waiting'); setLive(true); };
        next.onerror = () => { stage.classList.remove('is-waiting'); setLive(false); };
        next.src = `${plate.frame || 'api/plate-frame'}?t=${Date.now()}`;
    }
    function run() {
        clearInterval(timer);
        timer = null;
        if (plate?.enabled && onPage()) { tick(); timer = setInterval(tick, 1000); }
    }

    function render() {
        const can = !window.helmetAccess || window.helmetAccess.can('view');
        card.hidden = !(can && plate?.enabled);
        if (card.hidden) { setLive(false); run(); return; }
        const r = plate.roi;
        roiEl.hidden = !r;
        $('plateCamHint').hidden = !r;
        if (r) Object.assign(roiEl.style, { left: `${r.x * 100}%`, top: `${r.y * 100}%`, width: `${r.w * 100}%`, height: `${r.h * 100}%` });
        const [a, b] = plate.window || [];
        sub.textContent = a != null && b != null
            ? `ถ่ายป้ายทะเบียน ${a}–${b} วินาทีหลังคนไม่สวมหมวกข้ามเส้น`
            : 'ถ่ายป้ายทะเบียนเมื่อคนไม่สวมหมวกข้ามเส้น';
        run();
    }

    sys.subscribe(st => {
        const next = st.plate || null;
        if (JSON.stringify(next) === JSON.stringify(plate)) return;
        plate = next;
        render();
    });
    // start or stop with the page and the tab
    new MutationObserver(run).observe(page, { attributes: true, attributeFilter: ['class'] });
    document.addEventListener('visibilitychange', run);
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startHelmetPlateCam);
else startHelmetPlateCam();
