// Permission check for the page. Loaded in <head>: nothing is shown until the server
// says who is here and what they may do. The server enforces every permission on its
// own (pages and /api/), so this only decides what to show; hiding is not the lock.
//
// The only question asked is "does the server accept this browser's token?" (the cookie,
// checked by the server). No address checks: the same page works on the school Wi-Fi
// and remotely. Without a token that the server accepts, the page stays covered.
(function () {
    const html = document.documentElement;
    html.classList.add('auth-pending');

    const PERMS = ['dashboard', 'view', 'history', 'config', 'users', 'developer'];
    const PAGE_NEEDS = { dashboard: 'dashboard', view: 'view', log: 'history' };
    const PAGE_ORDER = ['dashboard', 'view', 'log', 'settings'];
    let me = null;
    let resolveReady;
    const ready = new Promise(r => { resolveReady = r; });

    const can = p => !!me && me.permissions.includes(p);
    const canSee = page => !PAGE_NEEDS[page] || can(PAGE_NEEDS[page]);
    const domReady = () => new Promise(r => {
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', r, { once: true });
        else r();
    });

    async function block(title, text, action) {
        await domReady();
        const box = document.getElementById('accessBlock');
        if (!box) return;
        document.getElementById('accessTitle').textContent = title;
        document.getElementById('accessText').textContent = text;
        const btn = document.getElementById('accessAction');
        btn.hidden = !action;
        if (action) { btn.textContent = action.label; btn.href = action.href; }
        box.hidden = false;
    }

    function apply() {
        PERMS.forEach(p => html.classList.toggle(`can-${p}`, can(p)));
        html.classList.toggle('is-guest', !!me && !me.username);
        // a page this account can't open is never left on screen
        const nav = window.helmetNav;
        if (nav) {
            const start = canSee(nav.current) ? nav.current : PAGE_ORDER.find(canSee);
            nav.navigateTo(start);
        }
        if (!can('history')) {
            window.helmetDashboard?.setRange?.(1);       // today only
            const tile = document.getElementById('todayNoHelmetBtn');
            if (tile) { tile.disabled = true; tile.classList.remove('today-link'); }
        }
    }

    async function load() {
        let res;
        try {
            res = await fetch('api/me', { cache: 'no-store', credentials: 'same-origin' });
        } catch {
            res = null;
        }
        if (res && res.status === 401) { location.replace('login.html'); return; }
        if (!res || !res.ok) {
            // say which link is broken: this device's connection, or the server program
            if (!navigator.onLine) {
                block('เครื่องนี้ไม่ได้เชื่อมต่อเครือข่าย', 'เชื่อมต่อ Wi-Fi หรืออินเทอร์เน็ตแล้วลองอีกครั้ง',
                    { label: 'ลองอีกครั้ง', href: location.pathname });
            } else {
                block('ติดต่อเซิร์ฟเวอร์ของระบบไม่ได้',
                    'หน้านี้ต้องเปิดผ่านโปรแกรมเซิร์ฟเวอร์ของระบบ (server.py) ที่คอมพิวเตอร์ศูนย์ควบคุม ตรวจว่าโปรแกรมเปิดอยู่ แล้วเปิดจากที่อยู่ของเครื่องนั้น',
                    { label: 'ลองอีกครั้ง', href: location.pathname });
            }
            return;
        }
        me = await res.json();
        await domReady();
        apply();
        html.classList.remove('auth-pending');
        resolveReady(me);
    }

    window.helmetAccess = {
        ready,
        can,
        canSee,
        me: () => me,
        // after a 403: permissions may have changed while the page was open
        async refresh() {
            try {
                const res = await fetch('api/me', { cache: 'no-store', credentials: 'same-origin' });
                if (res.status === 401) { location.replace('login.html'); return; }
                if (res.ok) { me = await res.json(); apply(); }
            } catch { /* keep what we had */ }
        },
    };

    load();
})();
