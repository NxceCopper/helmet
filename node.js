document.addEventListener('DOMContentLoaded', () => {
    const html = document.documentElement;
    const sidebar = document.getElementById('sidebar');
    const floatingNav = document.getElementById('floatingNav');
    const toggleNavBtn = document.getElementById('toggleNav');
    const toggleSidebarBtn = document.getElementById('toggleSidebar');
    const themeToggleBtn = document.getElementById('themeToggle');
    const qrBtn = document.getElementById('qrBtn');
    const qrOverlay = document.getElementById('qrOverlay');
    const qrBackdrop = document.getElementById('qrBackdrop');
    const qrClose = document.getElementById('qrClose');

    // ---- Theme Toggle ----
    const themeColorMeta = document.querySelector('meta[name="theme-color"]');
    let themeTimer = null;

    function setTheme(theme, animate = false) {
        if (animate) {
            html.classList.add('theme-switching');
            clearTimeout(themeTimer);
            themeTimer = setTimeout(() => html.classList.remove('theme-switching'), 450);
        }
        html.setAttribute('data-theme', theme);
        themeColorMeta?.setAttribute('content', theme === 'dark' ? '#1e1e1e' : '#f5f5f7');
        const nextLabel = theme === 'dark' ? 'ใช้โหมดสว่าง' : 'ใช้โหมดมืด';
        themeToggleBtn.title = nextLabel;
        themeToggleBtn.setAttribute('aria-label', nextLabel);
    }

    // Follow the system appearance by default (dark-mode.md › Best practices).
    // The toggle is only an override, and it clears itself once it matches the system again.
    const systemDark = window.matchMedia('(prefers-color-scheme: dark)');
    const systemTheme = () => (systemDark.matches ? 'dark' : 'light');
    // the override is kept in memory too, so it works even where storage is blocked
    let themeOverride = (() => { try { return localStorage.getItem('helmet-theme'); } catch (e) { return null; } })();
    const appearanceControls = [...document.querySelectorAll('.appearance-control')];

    function setOverride(value) {
        themeOverride = value;
        try {
            if (value) localStorage.setItem('helmet-theme', value);
            else localStorage.removeItem('helmet-theme');
        } catch (e) {}
    }

    // ลักษณะที่ปรากฏ: อัตโนมัติ / สว่าง / มืด (in Settings and in the phone's อื่นๆ card)
    function syncAppearanceControl(focusIn = null) {
        const value = themeOverride || 'auto';
        appearanceControls.forEach(control => {
            [...control.querySelectorAll('button')].forEach((b, i) => {
                const on = b.dataset.value === value;
                b.setAttribute('aria-checked', String(on));
                b.tabIndex = on ? 0 : -1;
                if (on) { control.style.setProperty('--seg-index', i); if (focusIn === control) b.focus(); }
            });
        });
    }

    function setAppearance(value, focusIn = null) {
        setOverride(value === 'auto' ? null : value);
        setTheme(themeOverride || systemTheme(), true);
        syncAppearanceControl(focusIn);
    }

    setTheme(themeOverride || systemTheme());
    syncAppearanceControl();

    appearanceControls.forEach(control => {
        const buttons = [...control.querySelectorAll('button')];
        buttons.forEach((b, i) => {
            b.addEventListener('click', () => setAppearance(b.dataset.value));
            b.addEventListener('keydown', e => {
                if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
                e.preventDefault();
                const next = buttons[(i + (e.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length];
                setAppearance(next.dataset.value, control);
            });
        });
    });

    // the sidebar toggle is a quick override; matching the system again returns to อัตโนมัติ
    themeToggleBtn.addEventListener('click', () => {
        const next = html.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
        setOverride(next === systemTheme() ? null : next);
        setTheme(next, true);
        syncAppearanceControl();
    });

    systemDark.addEventListener('change', () => {
        if (!themeOverride) setTheme(systemTheme(), true);
    });

    // iOS Safari only shows :active press states once a touch listener exists
    document.addEventListener('touchstart', () => {}, { passive: true });

    // ---- Sliding selection pill ----
    const indicators = [...document.querySelectorAll('.nav-indicator')];

    function placeIndicator(indicator, instant = false) {
        const nav = indicator.parentElement;
        const active = nav.querySelector('.active');
        if (!active || active.closest('.nav-section.collapsed')) {
            indicator.classList.remove('ready');
            return;
        }
        if (instant) indicator.classList.add('instant');
        indicator.style.setProperty('--ind-x', `${active.offsetLeft}px`);
        indicator.style.setProperty('--ind-y', `${active.offsetTop}px`);
        indicator.style.setProperty('--ind-w', `${active.offsetWidth}px`);
        indicator.style.setProperty('--ind-h', `${active.offsetHeight}px`);
        indicator.classList.add('ready');
        if (instant) {
            void indicator.offsetWidth; // commit position before re-enabling transitions
            indicator.classList.remove('instant');
        }
    }

    const placeAllIndicators = (instant = false) =>
        indicators.forEach(ind => placeIndicator(ind, instant));

    // ---- Sidebar sections — collapse like Finder's sidebar headings ----
    const sidebarIndicator = sidebar.querySelector('.nav-indicator');
    let collapsedSections = [];
    try { collapsedSections = JSON.parse(localStorage.getItem('helmet-collapsed') || '[]'); } catch (e) {}

    function setSectionCollapsed(section, collapsed) {
        section.classList.toggle('collapsed', collapsed);
        section.querySelector('.nav-section-header').setAttribute('aria-expanded', String(!collapsed));
        section.querySelector('.nav-section-items').inert = collapsed;
    }

    document.querySelectorAll('.nav-section').forEach(section => {
        setSectionCollapsed(section, collapsedSections.includes(section.dataset.section));
        section.querySelector('.nav-section-header').addEventListener('click', () => {
            const collapsed = !section.classList.contains('collapsed');
            setSectionCollapsed(section, collapsed);
            const keys = [...document.querySelectorAll('.nav-section.collapsed')].map(s => s.dataset.section);
            try { localStorage.setItem('helmet-collapsed', JSON.stringify(keys)); } catch (e) {}
            placeIndicator(sidebarIndicator);
        });
    });

    // items below a collapsing section move every frame — keep the pill glued to its row
    if ('ResizeObserver' in window) {
        const ro = new ResizeObserver(() => placeIndicator(sidebarIndicator, true));
        document.querySelectorAll('.nav-section-items').forEach(el => ro.observe(el));
    }

    // ---- Nav Mode Toggle (state lives on <html data-nav>, CSS does the choreography) ----
    const narrowWindow = window.matchMedia('(max-width: 900px)');
    const savedNavMode = () => { try { return localStorage.getItem('helmet-nav') || 'sidebar'; } catch (e) { return 'sidebar'; } };

    // The bar arrives as one long pill, then อื่นๆ splits off into its own circle
    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let splitTimer = null;
    function playNavSplit(delay) {
        clearTimeout(splitTimer);
        floatingNav.classList.remove('nav-splitting');
        if (prefersReducedMotion.matches) { floatingNav.classList.remove('nav-merged'); return; }
        floatingNav.classList.add('nav-merge-instant', 'nav-merged');
        void floatingNav.offsetWidth; // commit the merged shape with no transition
        floatingNav.classList.remove('nav-merge-instant');
        splitTimer = setTimeout(() => {
            floatingNav.classList.remove('nav-merged');
            floatingNav.classList.add('nav-splitting');
            splitTimer = setTimeout(() => floatingNav.classList.remove('nav-splitting'), 850);
        }, delay);
    }

    function setNavMode(mode, persist = true) {
        const floating = mode === 'floating';
        const firstShow = !setNavMode.ran;
        const wasFloating = html.getAttribute('data-nav') === 'floating' && setNavMode.ran;
        setNavMode.ran = true;
        if (floating && !wasFloating) {
            // the signature moment: the bar glides in as one long pill and, just as it
            // settles, อื่นๆ splits off into its own circle. On first paint the CSS
            // transitions are still off, so the glide is a keyframe (.nav-arrive).
            if (firstShow && !prefersReducedMotion.matches) {
                floatingNav.classList.add('nav-arrive');
                floatingNav.addEventListener('animationend', function done(e) {
                    if (e.target !== floatingNav || e.animationName !== 'navArrive') return;
                    floatingNav.classList.remove('nav-arrive');
                    floatingNav.removeEventListener('animationend', done);
                });
            }
            playNavSplit(firstShow ? 420 : 460);
        }

        html.toggleAttribute('data-nav', floating);
        if (floating) html.setAttribute('data-nav', 'floating');
        // keep hidden chrome out of the tab order / accessibility tree
        sidebar.inert = floating;
        floatingNav.inert = !floating;
        if (persist) { try { localStorage.setItem('helmet-nav', mode); } catch (e) {} }
    }

    // Narrow windows hide the sidebar automatically (sidebars.md › Desktop) without
    // overwriting the person's choice, which comes back when the window widens.
    // The trailing circle holds whatever stands apart from the tabs: the sidebar
    // button on wide windows, อื่นๆ where there is no sidebar to bring back.
    const miscTab = floatingNav.querySelector('.float-item[data-page="misc"]');
    const applyNavForWidth = () => {
        miscTab.classList.toggle('float-circle', narrowWindow.matches);
        toggleSidebarBtn.classList.toggle('float-circle', !narrowWindow.matches);
        setNavMode(narrowWindow.matches ? 'floating' : savedNavMode(), false);
        placeAllIndicators(true);
    };
    applyNavForWidth();
    narrowWindow.addEventListener('change', applyNavForWidth);

    function toggleNavMode(fromKeyboard = false) {
        const toFloating = html.getAttribute('data-nav') !== 'floating';
        if (!toFloating && narrowWindow.matches) return; // no room for the sidebar
        setNavMode(toFloating ? 'floating' : 'sidebar');
        if (!fromKeyboard) (toFloating ? toggleSidebarBtn : toggleNavBtn).focus({ preventScroll: true });
    }

    toggleNavBtn.addEventListener('click', () => toggleNavMode());
    toggleSidebarBtn.addEventListener('click', () => toggleNavMode());

    // ⌃⌘S like Finder's Show/Hide Sidebar; Ctrl+Alt+S elsewhere
    const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
    const shortcutLabel = isMac ? '⌃⌘S' : 'Ctrl+Alt+S';
    toggleNavBtn.title = `ซ่อนแถบด้านข้าง (${shortcutLabel})`;
    toggleSidebarBtn.title = `แสดงแถบด้านข้าง (${shortcutLabel})`;
    document.addEventListener('keydown', (e) => {
        const combo = isMac ? (e.ctrlKey && e.metaKey) : (e.ctrlKey && e.altKey);
        if (combo && e.code === 'KeyS' && !e.repeat) {
            e.preventDefault();
            toggleNavMode(true);
        }
    });

    // ---- Page Navigation ----
    let currentPage = document.querySelector('.page.active')?.id.replace('page-', '') || 'dashboard';

    function navigateTo(page) {
        // pages this account may not open stay closed (the server refuses their data too)
        if (window.helmetAccess && !window.helmetAccess.canSee(page)) return;
        document.querySelectorAll('.nav-item, .float-item').forEach(item => {
            const isActive = item.dataset.page === page;
            item.classList.toggle('active', isActive);
            if (isActive) item.setAttribute('aria-current', 'page');
            else item.removeAttribute('aria-current');
        });
        placeAllIndicators();

        if (page === currentPage) return;
        currentPage = page;
        document.querySelectorAll('.page').forEach(p => {
            const isTarget = p.id === `page-${page}`;
            if (isTarget) {
                p.classList.remove('active');
                void p.offsetWidth; // restart the enter animation
                p.classList.add('active');
            } else {
                p.classList.remove('active');
            }
        });
    }

    window.helmetNav = { navigateTo, get current() { return currentPage; } };

    document.querySelectorAll('[data-page]').forEach(item => {
        item.addEventListener('click', (e) => {
            e.preventDefault();
            if (item.dataset.page === 'misc' && item.closest('.floating-nav')) {
                toggleMiscPop();
                return;
            }
            navigateTo(item.dataset.page);
        });
    });


    // ---- Press and slide the tab bar's selection, like iOS ----
    const floatIndicator = floatingNav.querySelector('.nav-indicator');
    let drag = null;
    let swallowClick = false;
    const barTabs = () => [...floatingNav.querySelectorAll('.float-item:not(.float-circle)')];

    function tabUnder(clientX) {
        const tabs = barTabs();
        let best = tabs[0], bestDist = Infinity;
        tabs.forEach(tab => {
            const r = tab.getBoundingClientRect();
            const d = Math.abs(clientX - (r.left + r.width / 2));
            if (d < bestDist) { best = tab; bestDist = d; }
        });
        return best;
    }

    const phoneWidth = window.matchMedia('(max-width: 640px)');
    floatingNav.addEventListener('pointerdown', e => {
        // phone only: a finger on the bottom bar, not a mouse on desktop
        if (e.button !== 0 || e.pointerType === 'mouse' || !phoneWidth.matches) return;
        const tab = e.target.closest('.float-item');
        if (!tab || tab.classList.contains('float-circle')) return;
        drag = { id: e.pointerId, startX: e.clientX, moved: false, over: tab };
        floatingNav.setPointerCapture(e.pointerId);
    });

    floatingNav.addEventListener('pointermove', e => {
        if (!drag || e.pointerId !== drag.id) return;
        if (!drag.moved) {
            if (Math.abs(e.clientX - drag.startX) < 6) return;
            drag.moved = true;
            floatingNav.classList.add('nav-dragging');
            floatIndicator.classList.add('ready');
        }
        const tabs = barTabs();
        const navLeft = floatingNav.getBoundingClientRect().left;
        const w = drag.over.offsetWidth;
        const min = tabs[0].offsetLeft;
        const max = tabs[tabs.length - 1].offsetLeft;
        const x = Math.min(max, Math.max(min, e.clientX - navLeft - w / 2));
        floatIndicator.style.setProperty('--ind-x', `${x}px`);
        floatIndicator.style.setProperty('--ind-y', `${drag.over.offsetTop}px`);
        floatIndicator.style.setProperty('--ind-w', `${w}px`);
        floatIndicator.style.setProperty('--ind-h', `${drag.over.offsetHeight}px`);
        const over = tabUnder(e.clientX);
        if (over !== drag.over) {
            drag.over.classList.remove('drag-over');
            drag.over = over;
            navigator.vibrate?.(6);
        }
        over.classList.add('drag-over');
    });

    function endDrag(e, commit) {
        if (!drag || e.pointerId !== drag.id) return;
        const { moved, over } = drag;
        drag = null;
        floatingNav.classList.remove('nav-dragging');
        over.classList.remove('drag-over');
        if (!moved) return; // a plain tap — the click handler navigates
        swallowClick = true;
        setTimeout(() => { swallowClick = false; }, 0);
        if (commit) navigateTo(over.dataset.page);
        else placeIndicator(floatIndicator);
    }
    floatingNav.addEventListener('pointerup', e => endDrag(e, true));
    floatingNav.addEventListener('pointercancel', e => endDrag(e, false));
    floatingNav.addEventListener('click', e => {
        if (swallowClick) { e.preventDefault(); e.stopPropagation(); swallowClick = false; }
    }, true);

    // initial pill placement (after fonts so widths are final), and on resize
    navigateTo(currentPage);
    placeAllIndicators(true);
    document.fonts?.ready.then(() => placeAllIndicators(true));
    let resizeRaf = 0;
    window.addEventListener('resize', () => {
        cancelAnimationFrame(resizeRaf);
        resizeRaf = requestAnimationFrame(() => placeAllIndicators(true));
    });

    // enable transitions only once the first frame is on screen
    requestAnimationFrame(() => requestAnimationFrame(() => html.classList.remove('preload')));

    // ---- QR card 3D tilt — spring-smoothed, follows the pointer ----
    const tilt = (() => {
        const card = document.getElementById('qrModal');
        const MAX = 12;          // degrees at the card edge
        const PRESS_MAX = 18;    // stronger lean while pressed
        const PARALLAX = 7;      // px the QR code drifts
        const STIFFNESS = 0.14;  // spring pull per frame
        const DAMPING = 0.72;    // velocity kept per frame

        // each channel: [value, velocity, target]
        const ch = { rx: [0, 0, 0], ry: [0, 0, 0], s: [1, 0, 1], g: [0, 0, 0], gx: [50, 0, 50], gy: [0, 0, 0] };
        let raf = 0;
        let pressed = false;
        let inside = false;
        let last = null; // last pointer position in card space (0..1)

        const enabled = () => qrState === 'open' && !reduceMotion.matches;

        function aim() {
            if (!last) {
                ch.rx[2] = 0; ch.ry[2] = 0; ch.g[2] = 0;
                ch.gx[2] = 50; ch.gy[2] = 0;
                ch.s[2] = pressed ? 0.97 : 1;
                return;
            }
            const max = pressed ? PRESS_MAX : MAX;
            const nx = last.x * 2 - 1; // -1 .. 1
            const ny = last.y * 2 - 1;
            // edge under the cursor dips away from the viewer
            ch.ry[2] = nx * max;
            ch.rx[2] = -ny * max;
            ch.gx[2] = last.x * 100;
            ch.gy[2] = last.y * 100;
            ch.g[2] = pressed ? 1 : 0.75;
            ch.s[2] = pressed ? 0.97 : 1.015;
        }

        function write() {
            card.style.setProperty('--rx', `${ch.rx[0].toFixed(3)}deg`);
            card.style.setProperty('--ry', `${ch.ry[0].toFixed(3)}deg`);
            card.style.setProperty('--ts', ch.s[0].toFixed(4));
            card.style.setProperty('--go', Math.max(0, ch.g[0]).toFixed(3));
            card.style.setProperty('--gx', `${ch.gx[0].toFixed(2)}%`);
            card.style.setProperty('--gy', `${ch.gy[0].toFixed(2)}%`);
            card.style.setProperty('--px', `${(ch.ry[0] / MAX * PARALLAX).toFixed(2)}px`);
            card.style.setProperty('--py', `${(-ch.rx[0] / MAX * PARALLAX).toFixed(2)}px`);
        }

        function step() {
            let moving = false;
            for (const c of Object.values(ch)) {
                c[1] = (c[1] + (c[2] - c[0]) * STIFFNESS) * DAMPING;
                c[0] += c[1];
                if (Math.abs(c[1]) > 0.001 || Math.abs(c[2] - c[0]) > 0.001) moving = true;
            }
            write();
            raf = moving ? requestAnimationFrame(step) : 0;
        }

        const kick = () => { if (!raf) raf = requestAnimationFrame(step); };

        function track(e) {
            const r = card.getBoundingClientRect();
            last = {
                x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)),
                y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)),
            };
        }

        return {
            move(e) {
                if (!enabled()) return;
                inside = true;
                track(e);
                aim();
                kick();
            },
            leave() {
                inside = false;
                if (pressed) return; // keep leaning while dragging off the edge
                last = null;
                aim();
                kick();
            },
            press(e) {
                if (!enabled()) return;
                pressed = true;
                track(e);
                aim();
                kick();
            },
            release() {
                if (!pressed) return;
                pressed = false;
                if (!inside) last = null; // let go outside the card → settle flat
                aim();
                kick();
            },
            reset() {
                cancelAnimationFrame(raf);
                raf = 0;
                pressed = false;
                inside = false;
                last = null;
                for (const [k, c] of Object.entries(ch)) {
                    const rest = k === 's' ? 1 : k === 'gx' ? 50 : 0;
                    c[0] = c[2] = rest;
                    c[1] = 0;
                }
                write();
            },
        };
    })();

    // ---- QR Modal — button slides along a curve & morphs into the card ----
    const qrModal = document.getElementById('qrModal');
    const qrInner = document.getElementById('qrInner');
    const qrMorphIcon = document.getElementById('qrMorphIcon');
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

    // the morph is the motion here; it lands without overshoot (an overshoot on
    // width/height reads as rubber, not glass) on the same curve as --ease-ios
    const OPEN_MS = 520;
    const CLOSE_MS = 400;
    const OPEN_EASE = 'cubic-bezier(0.32, 0.72, 0, 1)';
    const CLOSE_EASE = 'cubic-bezier(0.45, 0, 0.2, 1)';

    let qrState = 'closed'; // closed | opening | open | closing
    let qrOrigin = qrBtn; // the top-right button, or the อื่นๆ circle on phones
    let morphAnim = null;
    let iconAnim = null;
    let contentTimer = null;

    const lerp = (a, b, t) => a + (b - a) * t;

    // Keyframes from the button (t=0) to the card (t=1), position following a
    // quadratic Bézier so the shell swoops instead of travelling in a line.
    function buildMorphFrames() {
        const finalW = qrInner.offsetWidth;
        const finalH = qrInner.offsetHeight;
        qrModal.style.setProperty('--qr-h', `${finalH}px`);

        const btn = qrOrigin.getBoundingClientRect();
        const startW = btn.width;
        const startH = btn.height;
        // offset of the button's centre from the viewport centre (where the card rests)
        const sx = btn.left + btn.width / 2 - window.innerWidth / 2;
        const sy = btn.top + btn.height / 2 - window.innerHeight / 2;
        // control point: drop down first, then sweep across into the centre
        const cx = sx * 0.92;
        const cy = sy * 0.08;

        const rootStyle = getComputedStyle(html);
        const v = name => rootStyle.getPropertyValue(name).trim();
        const startShadow = `${v('--btn-shadow')}, ${v('--glass-inset')}`;
        const endShadow = `${v('--modal-shadow')}, ${v('--glass-inset')}`;
        const startBg = getComputedStyle(qrOrigin).backgroundColor;
        const endBg = v('--modal-bg');
        const endRadius = parseFloat(getComputedStyle(qrModal).borderTopLeftRadius) || 20;

        const steps = 28;
        const frames = [];
        for (let i = 0; i <= steps; i++) {
            const t = i / steps;
            const mt = 1 - t;
            const x = mt * mt * sx + 2 * mt * t * cx;
            const y = mt * mt * sy + 2 * mt * t * cy;
            // travel small first, expand on arrival; width leads height so the
            // circle stretches into the card instead of inflating uniformly
            const tw = Math.pow(t, 1.35);
            const th = Math.pow(t, 1.7);
            const w = lerp(startW, finalW, tw);
            const h = lerp(startH, finalH, th);
            // stay a perfect pill/circle while small, settle to the card radius
            const r = Math.min(Math.min(w, h) / 2, lerp(startW / 2, endRadius, t) + (1 - t) * 40);
            const frame = {
                offset: t,
                transform: `translate(${x}px, ${y}px)`,
                width: `${w}px`,
                height: `${h}px`,
                borderRadius: `${r}px`,
            };
            if (i === 0) Object.assign(frame, { backgroundColor: startBg, boxShadow: startShadow });
            if (i === steps) Object.assign(frame, { backgroundColor: endBg, boxShadow: endShadow });
            frames.push(frame);
        }
        return frames;
    }

    function stopMorph() {
        clearTimeout(contentTimer);
        morphAnim?.cancel();
        iconAnim?.cancel();
        morphAnim = iconAnim = null;
    }

    function openQR(origin = qrBtn) {
        if (qrState === 'open' || qrState === 'opening') return;
        qrOrigin = origin;
        stopMorph();
        qrOverlay.classList.remove('closing', 'content-in');
        qrOverlay.classList.add('open');
        qrOverlay.setAttribute('aria-hidden', 'false');
        setTimeout(() => qrClose.focus({ preventScroll: true }), reduceMotion.matches ? 0 : OPEN_MS * 0.5);

        if (reduceMotion.matches) {
            qrState = 'open';
            fitQR();
            qrOverlay.classList.add('content-in');
            return;
        }

        qrState = 'opening';
        tilt.reset();
        const frames = buildMorphFrames();
        qrOrigin.style.visibility = 'hidden'; // the shell *is* the button now

        morphAnim = qrModal.animate(frames, { duration: OPEN_MS, easing: OPEN_EASE, fill: 'both' });
        iconAnim = qrMorphIcon.animate(
            [{ opacity: 1, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(0.6)' }],
            { duration: OPEN_MS * 0.35, easing: 'ease-out', fill: 'both' }
        );
        contentTimer = setTimeout(() => qrOverlay.classList.add('content-in'), OPEN_MS * 0.45);

        morphAnim.onfinish = () => {
            // hand control back to CSS so theme changes etc. still apply
            stopMorph();
            qrState = 'open';
            fitQR();
        };
    }

    // the card follows its content once open (the other tab's address can wrap to two lines)
    function fitQR() {
        if (qrState === 'open') qrModal.style.setProperty('--qr-h', `${qrInner.offsetHeight}px`);
    }
    if ('ResizeObserver' in window) new ResizeObserver(fitQR).observe(qrInner);

    function closeQR() {
        if (qrState === 'closed' || qrState === 'closing') return;
        stopMorph();
        qrOverlay.classList.remove('content-in');
        qrOverlay.classList.add('closing');
        qrOverlay.classList.remove('open');

        const finish = () => {
            stopMorph();
            qrOverlay.classList.remove('closing');
            qrOrigin.style.visibility = '';
            qrOverlay.setAttribute('aria-hidden', 'true');
            qrState = 'closed';
            qrOrigin.focus({ preventScroll: true });
        };

        if (reduceMotion.matches) { finish(); return; }

        qrState = 'closing';
        tilt.reset();
        qrOrigin.style.visibility = 'hidden';
        // same curve, played backwards into the button
        const frames = buildMorphFrames()
            .reverse()
            .map(f => ({ ...f, offset: 1 - f.offset }));

        // let the content fade a beat before the card starts shrinking
        const delay = 70;
        morphAnim = qrModal.animate(frames, { duration: CLOSE_MS, delay, easing: CLOSE_EASE, fill: 'both' });
        iconAnim = qrMorphIcon.animate(
            [{ opacity: 0, transform: 'scale(0.6)' }, { opacity: 1, transform: 'scale(1)' }],
            { duration: CLOSE_MS * 0.35, delay: delay + CLOSE_MS * 0.65, easing: 'ease-in', fill: 'both' }
        );
        morphAnim.onfinish = finish;
    }

    qrBtn.addEventListener('click', () => openQR(qrBtn));

    // ---- Floating nav: the อื่นๆ button morphs into a card next to it ----
    const miscPop = document.getElementById('miscPop');
    const miscCatcher = document.getElementById('miscCatcher');
    const miscCircle = floatingNav.querySelector('.float-item[data-page="misc"]');
    const POP_OPEN_MS = 420;
    const POP_CLOSE_MS = 280;
    let popState = 'closed';
    let popAnim = null;
    let popContentTimer = null;

    // Anchor the card to the button: above it when the bar is at the bottom (phone),
    // below it when the bar is at the top, right edges lined up, kept on screen.
    let popBelow = false;
    function placeMiscPop() {
        const btn = miscCircle.getBoundingClientRect();
        const W = miscPop.offsetWidth;
        // fixed boxes measure right/bottom from the viewport minus any scrollbar
        const vw = html.clientWidth, vh = html.clientHeight;
        popBelow = btn.top + btn.height / 2 < vh / 2;
        const right = Math.min(vw - 12, Math.max(btn.right, W + 12));
        miscPop.style.right = `${vw - right}px`;
        miscPop.style.left = 'auto';
        miscPop.style.top = popBelow ? `${btn.bottom + 10}px` : 'auto';
        miscPop.style.bottom = popBelow ? 'auto' : `${vh - btn.top + 10}px`;
    }

    function popFrames() {
        const card = miscPop.getBoundingClientRect();
        const btn = miscCircle.getBoundingClientRect();
        // the card grows from the edge it is pinned to, so start on the button
        const dy = popBelow ? btn.top - card.top : btn.bottom - card.bottom;
        const dx = btn.right - card.right;
        const W = card.width, H = card.height, bw = btn.width, bh = btn.height;
        return [
            { offset: 0, width: `${bw}px`, height: `${bh}px`, borderRadius: `${Math.min(bw, bh) / 2}px`, transform: `translate(${dx}px, ${dy}px)` },
            // width leads height, so the button stretches into the card
            { offset: 0.45, width: `${lerp(bw, W, 0.7)}px`, height: `${lerp(bh, H, 0.4)}px`, borderRadius: '30px', transform: `translate(${dx * 0.3}px, ${dy * 0.35}px)` },
            { offset: 1, width: `${W}px`, height: `${H}px`, borderRadius: '24px', transform: 'translate(0, 0)' },
        ];
    }

    function openMiscPop() {
        if (popState === 'open' || popState === 'opening') return;
        popAnim?.cancel();
        clearTimeout(popContentTimer);
        miscPop.hidden = false;
        miscCatcher.hidden = false;
        placeMiscPop();
        miscCircle.classList.add('pop-open');
        miscCircle.setAttribute('aria-expanded', 'true');
        const focusFirst = () => miscPop.querySelector('[aria-checked="true"]')?.focus({ preventScroll: true });
        if (reduceMotion.matches) { popState = 'open'; focusFirst(); return; }
        popState = 'opening';
        miscPop.classList.add('content-hidden');
        popAnim = miscPop.animate(popFrames(), { duration: POP_OPEN_MS, easing: OPEN_EASE });
        popContentTimer = setTimeout(() => miscPop.classList.remove('content-hidden'), POP_OPEN_MS * 0.4);
        popAnim.onfinish = () => { popAnim = null; popState = 'open'; focusFirst(); };
    }

    function closeMiscPop({ instant = false, refocus = true } = {}) {
        if (popState === 'closed' || popState === 'closing') return;
        popAnim?.cancel();
        clearTimeout(popContentTimer);
        miscCircle.classList.remove('pop-open');
        miscCircle.setAttribute('aria-expanded', 'false');
        const finish = () => {
            miscPop.hidden = true;
            popAnim?.cancel(); // drop the held last frame so the next open starts clean
            popAnim = null;
            miscCatcher.hidden = true;
            miscPop.classList.remove('content-hidden');
            popState = 'closed';
            if (refocus) miscCircle.focus({ preventScroll: true });
        };
        if (instant || reduceMotion.matches) { finish(); return; }
        popState = 'closing';
        miscPop.classList.add('content-hidden');
        const frames = popFrames().reverse().map(f => ({ ...f, offset: 1 - f.offset }));
        popAnim = miscPop.animate(frames, { duration: POP_CLOSE_MS, delay: 60, easing: CLOSE_EASE, fill: 'forwards' });
        popAnim.onfinish = finish;
    }

    function toggleMiscPop() {
        if (popState === 'open' || popState === 'opening') closeMiscPop();
        else openMiscPop();
    }

    miscCatcher.addEventListener('click', () => closeMiscPop({ refocus: false }));
    document.getElementById('miscShareQr').addEventListener('click', () => {
        closeMiscPop({ instant: true, refocus: false });
        openQR(miscCircle); // the circle swoops into the QR card
    });
    document.getElementById('miscOpenPage').addEventListener('click', () => {
        closeMiscPop({ refocus: false });
        navigateTo('misc');
    });
    document.addEventListener('keydown', e => {
        if (e.key === 'Escape' && (popState === 'open' || popState === 'opening')) closeMiscPop();
    });
    // the bar moves (resize, back to the sidebar): drop the card rather than leave it floating
    window.addEventListener('resize', () => closeMiscPop({ instant: true, refocus: false }));
    new MutationObserver(() => {
        if (html.getAttribute('data-nav') !== 'floating') closeMiscPop({ instant: true, refocus: false });
    }).observe(html, { attributes: true, attributeFilter: ['data-nav'] });
    // taps on the card's own controls (tabs, copy, close) don't tilt it; the card itself still does
    const onQrControl = e => !!e.target.closest('button, a, input, [role="tab"]');
    let touchOnControl = false;
    qrModal.addEventListener('pointermove', e => {
        if (touchOnControl || (e.pointerType !== 'mouse' && onQrControl(e))) return;
        tilt.move(e);
    });
    qrModal.addEventListener('pointerleave', () => tilt.leave());
    qrModal.addEventListener('pointerdown', e => {
        if (onQrControl(e)) {
            touchOnControl = e.pointerType !== 'mouse';
            return;
        }
        tilt.press(e);
    });
    const endQrPress = () => { touchOnControl = false; tilt.release(); };
    window.addEventListener('pointerup', endQrPress);
    window.addEventListener('pointercancel', endQrPress);
    qrClose.addEventListener('click', closeQR);
    qrBackdrop.addEventListener('click', closeQR);

    // Close QR with Escape key; Tab cycles through the card's own controls
    // (close · the two tabs' selected one · the copy button)
    document.addEventListener('keydown', (e) => {
        const qrIsOpen = qrState === 'open' || qrState === 'opening';
        if (e.key === 'Escape' && qrIsOpen) {
            closeQR();
        } else if (e.key === 'Tab' && qrIsOpen) {
            const stops = [...qrModal.querySelectorAll('button')]
                .filter(b => b.tabIndex >= 0 && !b.closest('[hidden]'));
            if (!stops.length) return;
            const at = stops.indexOf(document.activeElement);
            e.preventDefault();
            const next = at < 0 ? 0 : (at + (e.shiftKey ? -1 : 1) + stops.length) % stops.length;
            stops[next].focus();
        }
    });

    // ---- Dashboard: status + three floors (chart · totals · photos) ----
    // Replace makeSampleDashboard() with data from the detection backend and call
    // window.helmetDashboard.render({
    //   people:  { helmet, noHelmet },                       // riders + passengers, all time
    //   vehicles,                                            // vehicles counted, all time
    //   photos,                                              // evidence photos stored
    //   daily:   [{ date: 'YYYY-MM-DD', vehicles, helmet, noHelmet }],
    //   hourly:  [{ hour: 0–23, vehicles, helmet, noHelmet }], // today
    //   today:   { vehicles, riders, helmet, noHelmet },
    //   updatedAt, sample,
    // }).
    const RESULT_ORDER = ['helmet', 'noHelmet'];
    const RESULT_NAMES = { helmet: 'สวมหมวกกันน็อค', noHelmet: 'ไม่สวมหมวกกันน็อค' };
    const LOCALE = 'th-TH';
    const numberFmt = new Intl.NumberFormat(LOCALE);
    const decimalFmt = new Intl.NumberFormat(LOCALE, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
    const timeFmt = new Intl.DateTimeFormat(LOCALE, { hour: '2-digit', minute: '2-digit' });
    const dayFmt = new Intl.DateTimeFormat(LOCALE, { weekday: 'short', day: 'numeric', month: 'short' });
    const weekdayFmt = new Intl.DateTimeFormat(LOCALE, { weekday: 'short' });
    const shortDateFmt = new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'short' });
    const isoDay = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const parseDay = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };

    // Sample: 60 calendar days, school closed at weekends, helmet use slowly improving.
    // Riders average ~1.3 per vehicle (driver + the odd passenger).
    function makeSampleDashboard() {
        let seed = 20261125;
        const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
        const now = new Date();
        const daily = [];
        for (let i = 59; i >= 0; i--) {
            const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
            const weekend = d.getDay() === 0 || d.getDay() === 6;
            if (weekend) { daily.push({ date: isoDay(d), vehicles: 0, helmet: 0, noHelmet: 0 }); continue; }
            const people = Math.round(78 + rand() * 34);
            const progress = (59 - i) / 59;                       // 0 → 1 across the period
            const noRate = 0.085 - progress * 0.05 + rand() * 0.02; // ~9% falling to ~4%
            const noHelmet = Math.round(people * noRate);
            daily.push({ date: isoDay(d), vehicles: Math.round(people / 1.3), helmet: people - noHelmet, noHelmet });
        }

        // today, hour by hour: rush 6–8 and 15–17, a trickle at midday, nothing after now
        const weights = { 6: 0.9, 7: 1, 8: 0.45, 9: 0.08, 10: 0.05, 11: 0.06, 12: 0.1, 13: 0.06, 14: 0.08, 15: 0.7, 16: 0.85, 17: 0.4, 18: 0.1 };
        const schoolDay = now.getDay() !== 0 && now.getDay() !== 6;
        const hourly = [];
        for (let h = 6; h <= 18; h++) {
            const people = schoolDay && h <= now.getHours() ? Math.round(weights[h] * (34 + rand() * 12)) : 0;
            const noHelmet = Math.round(people * (0.035 + rand() * 0.03));
            hourly.push({ hour: h, vehicles: Math.round(people / 1.3), helmet: people - noHelmet, noHelmet });
        }
        const sum = (list, k) => list.reduce((a, d) => a + d[k], 0);
        const today = { vehicles: sum(hourly, 'vehicles'), helmet: sum(hourly, 'helmet'), noHelmet: sum(hourly, 'noHelmet') };
        today.riders = today.helmet + today.noHelmet;
        daily[daily.length - 1] = { date: isoDay(now), vehicles: today.vehicles, helmet: today.helmet, noHelmet: today.noHelmet };

        const people = { helmet: sum(daily, 'helmet'), noHelmet: sum(daily, 'noHelmet') };
        const total = people.helmet + people.noHelmet;
        return {
            sample: true, updatedAt: now, people, vehicles: sum(daily, 'vehicles'),
            photos: Math.round(total * 3.04), daily, hourly, today,
        };
    }

    const reduceMotionDash = window.matchMedia('(prefers-reduced-motion: reduce)');

    const shareBar = document.getElementById('shareBar');
    const shareTip = document.getElementById('shareTip');
    const peopleCard = document.querySelector('.dash-people');
    const trendSvg = document.getElementById('trendSvg');
    const trendTip = document.getElementById('trendTip');
    const trendWrap = document.getElementById('trendChart');
    const rangeControl = document.getElementById('rangeControl');
    const SVG_NS = 'http://www.w3.org/2000/svg';

    let dashData = null;
    let lastShares = {};
    let rangeDays = 7; // 1 = today, hour by hour

    // the bars currently on the chart: today's hours, or the last N days
    const isHourly = () => rangeDays === 1;
    const series = () => (dashData ? (isHourly() ? dashData.hourly : dashData.daily.slice(-rangeDays)) : []);
    const pad2 = n => String(n).padStart(2, '0');
    const itemLabel = d => (d.hour != null
        ? `${pad2(d.hour)}:00–${pad2(d.hour + 1)}:00 น.`
        : dayFmt.format(parseDay(d.date)));
    let activeIndex = -1;
    let firstRender = true;

    // whole-number percentages that always add up to 100 (largest remainder)
    function percentages(counts, total) {
        if (!total) return Object.fromEntries(RESULT_ORDER.map(k => [k, 0]));
        const floored = RESULT_ORDER.map(k => { const v = (counts[k] / total) * 100; return { k, v, f: Math.floor(v) }; });
        let left = 100 - floored.reduce((a, r) => a + r.f, 0);
        [...floored].sort((x, y) => (y.v - y.f) - (x.v - x.f)).forEach(r => { if (left > 0) { r.f++; left--; } });
        return Object.fromEntries(floored.map(r => [r.k, r.f]));
    }

    // count up once, on the first view only
    function countTo(el, value, format = v => numberFmt.format(v)) {
        // a newer number replaces any count still running on this element
        cancelAnimationFrame(el._countRaf);
        if (!firstRender || reduceMotionDash.matches || value === 0) { el.textContent = format(value); return; }
        const start = performance.now(), dur = 800;
        const tick = now => {
            // the frame clock can read a little before `start`: never let progress go below 0
            const t = Math.min(1, Math.max(0, (now - start) / dur));
            const eased = 1 - Math.pow(1 - t, 3);
            el.textContent = format(Math.round(value * eased));
            if (t < 1) el._countRaf = requestAnimationFrame(tick);
        };
        el._countRaf = requestAnimationFrame(tick);
    }

    // ---------- Floor 1 · chart ----------
    const niceStep = max => {
        const raw = max / 3;
        const mag = Math.pow(10, Math.floor(Math.log10(raw || 1)));
        return [1, 2, 2.5, 5, 10].map(m => m * mag).find(st => st >= raw) || raw;
    };

    function drawChart({ grow = false } = {}) {
        if (!dashData) return;
        const days = series();
        if (!days.length) { trendSvg.replaceChildren(); return; }
        const width = trendWrap.clientWidth;
        const height = trendWrap.clientHeight;
        const pad = { top: 8, right: 4, bottom: 24, left: 34 };
        const plotW = Math.max(10, width - pad.left - pad.right);
        const plotH = Math.max(10, height - pad.top - pad.bottom);
        // grouped bars: the scale follows the tallest single result, not the day's total
        const peak = Math.max(1, ...days.flatMap(d => RESULT_ORDER.map(k => d[k])));
        const step = niceStep(peak);
        const yMax = Math.max(step, Math.ceil(peak / step) * step);
        const y = v => pad.top + plotH - (v / yMax) * plotH;
        const slot = plotW / days.length;
        const GAP = slot < 20 ? 1 : 2, R = 4;
        const barW = Math.max(2, Math.min(22, (slot * 0.9 - GAP * 2) / RESULT_ORDER.length));
        const groupW = barW * RESULT_ORDER.length + GAP * (RESULT_ORDER.length - 1);

        trendSvg.setAttribute('viewBox', `0 0 ${width} ${height}`);
        trendSvg.replaceChildren();
        const el = (tag, attrs = {}, parent = trendSvg) => {
            const n = document.createElementNS(SVG_NS, tag);
            for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
            parent.appendChild(n);
            return n;
        };

        // recessive grid + y labels
        const grid = el('g', { class: 'chart-grid' });
        const axis = el('g', { class: 'chart-axis' });
        for (let v = 0; v <= yMax; v += step) {
            el('line', { x1: pad.left, x2: width - pad.right, y1: y(v), y2: y(v), class: v === 0 ? 'baseline' : '' }, grid);
            el('text', { x: pad.left - 8, y: y(v) + 4, 'text-anchor': 'end' }, axis).textContent = numberFmt.format(v);
        }

        // x labels: every 2 hours today; every day for a week; Mondays for a month
        days.forEach((d, i) => {
            let label;
            if (d.hour != null) {
                if (d.hour % 2) return;
                label = `${pad2(d.hour)}:00`;
            } else {
                const date = parseDay(d.date);
                if (rangeDays > 7 && date.getDay() !== 1) return;
                label = rangeDays <= 7 ? weekdayFmt.format(date) : shortDateFmt.format(date);
            }
            el('text', { x: pad.left + slot * (i + 0.5), y: height - 6, 'text-anchor': 'middle' }, axis).textContent = label;
        });

        // each slot: bars side by side — helmet, no helmet; 2px gaps; rounded tops
        days.forEach((d, i) => {
            const col = el('g', { class: 'chart-col', 'data-index': i, style: `--i:${i}` });
            const cx = pad.left + slot * (i + 0.5);
            el('rect', { class: 'hover-wash', x: cx - slot / 2 + 1, y: pad.top, width: Math.max(0, slot - 2), height: plotH, rx: 6 }, col);
            const bars = el('g', { class: 'bars' }, col);
            const y0 = y(0);
            RESULT_ORDER.forEach((k, j) => {
                if (d[k] <= 0) return;
                const x0 = cx - groupW / 2 + j * (barW + GAP);
                const y1 = Math.min(y0 - 1, y(d[k]));
                const h = y0 - y1;
                const r = Math.min(R, h, barW / 2);
                const path = `M${x0},${y0} V${y1 + r} Q${x0},${y1} ${x0 + r},${y1} H${x0 + barW - r} Q${x0 + barW},${y1} ${x0 + barW},${y1 + r} V${y0} Z`;
                el('path', { d: path, class: `seg-${k}` }, bars);
            });
            el('rect', { class: 'hit', x: cx - slot / 2, y: 0, width: slot, height: height }, col);
        });

        trendSvg.style.setProperty('--bar-stagger', `${Math.max(6, 160 / days.length)}ms`);
        if (grow && !reduceMotionDash.matches) {
            trendSvg.classList.remove('growing');
            void trendSvg.getBoundingClientRect();
            trendSvg.classList.add('growing');
        }
        if (activeIndex >= days.length) activeIndex = -1;
        setActiveDay(activeIndex, false);
    }

    function setActiveDay(index, announce = true) {
        activeIndex = index;
        const cols = trendSvg.querySelectorAll('.chart-col');
        cols.forEach(c => c.classList.toggle('is-active', Number(c.dataset.index) === index));
        if (index < 0 || !dashData) {
            delete trendSvg.dataset.active;
            trendTip.hidden = true;
            return;
        }
        trendSvg.dataset.active = '';
        const d = series()[index];
        if (!d) { setActiveDay(-1); return; }
        const total = RESULT_ORDER.reduce((a, k) => a + d[k], 0);
        trendTip.replaceChildren();
        const date = document.createElement('div');
        date.className = 'tip-date';
        date.textContent = itemLabel(d);
        trendTip.append(date);
        if (total === 0) {
            const none = document.createElement('div');
            none.className = 'tip-row';
            none.style.setProperty('--seg-color', 'transparent');
            none.textContent = d.hour != null ? 'ไม่มีรถผ่าน' : 'ไม่มีการตรวจ (โรงเรียนปิด)';
            trendTip.append(none);
        } else {
            [...RESULT_ORDER].reverse().forEach(k => {
                const row = document.createElement('div');
                row.className = 'tip-row';
                row.style.setProperty('--seg-color', `var(--status-${k === 'helmet' ? 'helmet' : 'none'})`);
                row.append(RESULT_NAMES[k]);
                const b = document.createElement('b');
                b.textContent = numberFmt.format(d[k]);
                row.append(b);
                trendTip.append(row);
            });
            const tot = document.createElement('div');
            tot.className = 'tip-total';
            tot.append(d.vehicles ? `รวม · รถ ${numberFmt.format(d.vehicles)} คัน` : 'รวม');
            const b = document.createElement('b');
            b.textContent = numberFmt.format(total);
            tot.append(b);
            trendTip.append(tot);
        }
        // place above the column, kept inside the card
        const col = trendSvg.querySelector(`.chart-col[data-index="${index}"] .hit`);
        const colBox = col.getBoundingClientRect();
        const wrapBox = trendWrap.getBoundingClientRect();
        trendTip.hidden = false;
        const tipW = trendTip.offsetWidth;
        const center = colBox.left - wrapBox.left + colBox.width / 2;
        trendTip.style.left = `${Math.min(Math.max(center, tipW / 2), wrapBox.width - tipW / 2)}px`;
        // sit just above that day's tallest bar (or the baseline on an empty day)
        const bars = trendSvg.querySelector(`.chart-col[data-index="${index}"] .bars`).getBoundingClientRect();
        const stackTop = (bars.height ? bars.top : colBox.bottom - 24) - wrapBox.top;
        trendTip.style.top = `${Math.max(-trendTip.offsetHeight + 8, stackTop - trendTip.offsetHeight - 10)}px`;
        if (announce) trendSvg.setAttribute('aria-description', trendTip.textContent);
    }

    // mouse: hover shows a day. touch: tap (or drag along) shows a day; tapping elsewhere closes it
    const pickDay = e => {
        const col = e.target.closest('.chart-col');
        if (col && Number(col.dataset.index) !== activeIndex) setActiveDay(Number(col.dataset.index), false);
    };
    trendSvg.addEventListener('pointermove', pickDay);
    trendSvg.addEventListener('pointerdown', e => { if (e.pointerType !== 'mouse') pickDay(e); });
    trendSvg.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') setActiveDay(-1); });
    document.addEventListener('pointerdown', e => {
        if (e.pointerType !== 'mouse' && activeIndex >= 0 && !trendSvg.contains(e.target)) setActiveDay(-1);
    });

    // keyboard: focus the chart, arrows move day by day
    trendSvg.setAttribute('tabindex', '0');
    trendSvg.addEventListener('keydown', e => {
        const n = series().length;
        if (!n) return;
        const moves = { ArrowRight: 1, ArrowLeft: -1, Home: -Infinity, End: Infinity };
        if (e.key in moves) {
            e.preventDefault();
            const from = activeIndex < 0 ? n - 1 : activeIndex;
            const next = Math.min(n - 1, Math.max(0, from + moves[e.key]));
            setActiveDay(Number.isFinite(next) ? next : (moves[e.key] > 0 ? n - 1 : 0));
        } else if (e.key === 'Escape') {
            setActiveDay(-1);
        }
    });
    trendSvg.addEventListener('focus', () => { if (activeIndex < 0 && dashData) setActiveDay(series().length - 1); });
    trendSvg.addEventListener('blur', () => setActiveDay(-1));

    function renderTrendText() {
        const days = series();
        const sums = RESULT_ORDER.reduce((o, k) => ({ ...o, [k]: days.reduce((a, d) => a + d[k], 0) }), {});
        const total = RESULT_ORDER.reduce((a, k) => a + sums[k], 0);
        const pct = percentages(sums, total);
        const span = isHourly() ? 'วันนี้' : `${rangeDays} วันล่าสุด`;
        document.getElementById('trendSummary').textContent = total
            ? `${span} · ตรวจ ${numberFmt.format(total)} คน · สวมหมวกกันน็อค ${pct.helmet}%`
            : `${span} · ${isHourly() ? 'ยังไม่มีรถผ่าน' : 'ไม่มีการตรวจ'}`;
        const tbody = document.querySelector('#trendTable tbody');
        tbody.replaceChildren(...days.map(d => {
            const tr = document.createElement('tr');
            const cells = [itemLabel(d), ...RESULT_ORDER.map(k => numberFmt.format(d[k])),
                numberFmt.format(RESULT_ORDER.reduce((a, k) => a + d[k], 0))];
            cells.forEach((c, i) => { const td = document.createElement(i ? 'td' : 'th'); if (!i) td.scope = 'row'; td.textContent = c; tr.append(td); });
            return tr;
        }));
    }

    // segmented control (radio group: arrows move the selection)
    const rangeButtons = [...rangeControl.querySelectorAll('button')];
    function setRange(days, focus = false) {
        if (days === rangeDays && !firstRender) return;
        rangeDays = days;
        rangeButtons.forEach((b, i) => {
            const on = Number(b.dataset.days) === days;
            b.setAttribute('aria-checked', String(on));
            b.tabIndex = on ? 0 : -1;
            if (on) { rangeControl.style.setProperty('--seg-index', i); if (focus) b.focus(); }
        });
        if (!dashData) return;
        activeIndex = -1;
        renderTrendText();
        drawChart({ grow: true });
    }
    rangeButtons.forEach((b, i) => {
        b.addEventListener('click', () => setRange(Number(b.dataset.days)));
        b.addEventListener('keydown', e => {
            if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
            e.preventDefault();
            const next = rangeButtons[(i + (e.key === 'ArrowRight' ? 1 : -1) + rangeButtons.length) % rangeButtons.length];
            setRange(Number(next.dataset.days), true);
        });
    });

    if ('ResizeObserver' in window) {
        let raf = 0;
        new ResizeObserver(() => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => drawChart()); }).observe(trendWrap);
    }

    // ---------- Floors 2 + 3 ----------
    // ---------- Floor 0 · today at a glance ----------
    function renderToday(today, hourly) {
        const t = today || (() => {
            const sum = k => hourly.reduce((a, d) => a + d[k], 0);
            return { vehicles: sum('vehicles'), helmet: sum('helmet'), noHelmet: sum('noHelmet') };
        })();
        const helmet = count(t.helmet), noHelmet = count(t.noHelmet);
        const riders = count(t.riders ?? helmet + noHelmet);
        const pct = percentages({ helmet, noHelmet }, helmet + noHelmet);
        countTo(document.getElementById('todayVehicles'), count(t.vehicles));
        countTo(document.getElementById('todayHelmet'), helmet);
        countTo(document.getElementById('todayNoHelmet'), noHelmet);
        document.getElementById('todayRiders').textContent = `ผู้ขับขี่และผู้ซ้อน ${numberFmt.format(riders)} คน`;
        document.getElementById('todayHelmetPct').textContent = helmet + noHelmet ? `${pct.helmet}% ของคนที่ผ่าน` : 'ยังไม่มีรถผ่าน';
    }

    // the system card: same wording as Settings, straight from helmetSystem.view()
    const statusCard = document.querySelector('.dash-status');
    const statusAction = document.getElementById('statusAction');
    if (statusCard && window.helmetSystem) {
        let currentAction = null;
        helmetSystem.subscribe(state => {
            const v = helmetSystem.view(state);
            statusCard.dataset.state = v.key;
            document.getElementById('statusTitle').textContent = v.title;
            document.getElementById('statusDesc').textContent = v.desc;
            currentAction = v.action;
            statusAction.hidden = !v.action;
            if (v.action) {
                statusAction.textContent = v.action.label;
                statusAction.classList.toggle('cam-btn-primary', !!v.action.primary);
            }
        });
        statusAction.addEventListener('click', () => { if (currentAction) helmetSystem.command(currentAction.command); });
    }
    document.getElementById('todayNoHelmetBtn')?.addEventListener('click', () => {
        navigateTo('log');
        document.dispatchEvent(new CustomEvent('helmet:open-evidence', { detail: { status: 'noHelmet', period: 1 } }));
    });

    const count = v => Math.max(0, Number(v) || 0);
    function renderDashboard(data) {
        const clean = d => ({ vehicles: count(d.vehicles), ...Object.fromEntries(RESULT_ORDER.map(k => [k, count(d[k])])) });
        dashData = {
            ...data,
            daily: Array.isArray(data.daily) ? data.daily.map(d => ({ date: d.date, ...clean(d) })) : [],
            hourly: Array.isArray(data.hourly) ? data.hourly.map(d => ({ hour: Number(d.hour), ...clean(d) })) : [],
        };
        renderToday(data.today, dashData.hourly);
        const counts = Object.fromEntries(RESULT_ORDER.map(k => [k, Math.max(0, Number(data.people?.[k]) || 0)]));
        const total = RESULT_ORDER.reduce((a, k) => a + counts[k], 0);
        const photos = Math.max(0, Number(data.photos) || 0);
        const shares = percentages(counts, total);
        lastShares = { counts, shares };

        countTo(document.getElementById('peopleTotal'), total);
        const vehicles = count(data.vehicles ?? dashData.daily.reduce((a, d) => a + d.vehicles, 0));
        const vehiclesEl = document.getElementById('vehiclesTotal');
        if (vehiclesEl) vehiclesEl.textContent = `จากรถ ${numberFmt.format(vehicles)} คัน`;
        countTo(document.getElementById('photosTotal'), photos);
        document.getElementById('photosPerPerson').textContent = total ? decimalFmt.format(photos / total) : '—';
        document.getElementById('dashUpdated').textContent =
            `อัปเดตล่าสุด ${timeFmt.format(data.updatedAt ? new Date(data.updatedAt) : new Date())} น.`;
        document.getElementById('dashSample').hidden = !data.sample;

        const empty = total === 0;
        document.getElementById('peopleEmpty').hidden = !empty;
        document.getElementById('resultList').hidden = empty;
        shareBar.hidden = empty;

        // share bar: a part at zero draws nothing; on first view the parts grow in from the left
        const segs = RESULT_ORDER.filter(k => counts[k] > 0).map(k => {
            const seg = document.createElement('span');
            seg.className = 'share-seg';
            seg.dataset.key = k;
            seg.style.flexBasis = '0';
            seg.style.flexGrow = (firstRender && !reduceMotionDash.matches) ? '0.0001' : counts[k];
            return seg;
        });
        shareBar.replaceChildren(...segs);
        if (firstRender && !reduceMotionDash.matches) {
            setTimeout(() => segs.forEach(seg => { seg.style.flexGrow = counts[seg.dataset.key]; }), 260);
        }
        shareBar.setAttribute('aria-label', empty ? 'ยังไม่มีการตรวจ' :
            RESULT_ORDER.map(k => `${RESULT_NAMES[k]} ${numberFmt.format(counts[k])} คน (${shares[k]}%)`).join(', '));

        document.querySelectorAll('.result').forEach(row => {
            const k = row.dataset.key;
            countTo(row.querySelector('[data-count]'), counts[k]);
            row.querySelector('[data-share]').textContent = `${shares[k]}%`;
        });

        renderTrendText();
        if (firstRender) {
            setRange(rangeDays);
        } else {

            drawChart();
        }
        // the count-up and growing bars are kept for the first numbers people actually see
        if (!html.classList.contains('skel-dash')) firstRender = false;
    }

    // hover: segment shows a tooltip; a row or segment brings its part forward
    function focusPart(key) {
        if (key) shareBar.dataset.focus = key;
        else delete shareBar.dataset.focus;
    }

    function showShareTip(e) {
        const seg = e.target.closest('.share-seg');
        if (!seg) return;
        const k = seg.dataset.key;
        focusPart(k);
        const card = peopleCard.getBoundingClientRect();
        const bar = shareBar.getBoundingClientRect();
        shareTip.replaceChildren();
        const name = document.createElement('strong');
        name.textContent = RESULT_NAMES[k];
        const value = document.createElement('span');
        value.className = 'tip-value';
        value.textContent = ` · ${numberFmt.format(lastShares.counts[k])} คน · ${lastShares.shares[k]}%`;
        shareTip.append(name, value);
        shareTip.style.left = `${Math.min(Math.max(e.clientX - card.left, 80), card.width - 80)}px`;
        shareTip.style.top = `${bar.top - card.top}px`;
        shareTip.hidden = false;
    }
    const hideShareTip = () => { shareTip.hidden = true; focusPart(null); };
    shareBar.addEventListener('pointermove', showShareTip);
    shareBar.addEventListener('pointerdown', e => { if (e.pointerType !== 'mouse') showShareTip(e); });
    shareBar.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') hideShareTip(); });
    document.addEventListener('pointerdown', e => {
        if (e.pointerType !== 'mouse' && !shareTip.hidden && !shareBar.contains(e.target) && !e.target.closest('.result')) hideShareTip();
    });
    // a thin bar is hard to hit with a finger: tapping a result row shows its part too
    document.querySelectorAll('.result').forEach(row => {
        row.addEventListener('pointerdown', e => {
            if (e.pointerType === 'mouse') return;
            const seg = shareBar.querySelector(`.share-seg[data-key="${row.dataset.key}"]`);
            if (!seg) return;
            const r = seg.getBoundingClientRect();
            showShareTip({ target: seg, clientX: r.left + r.width / 2 });
        });
    });

    document.querySelectorAll('.result').forEach(row => {
        row.addEventListener('pointerenter', () => focusPart(row.dataset.key));
        row.addEventListener('pointerleave', () => focusPart(null));
    });

    renderDashboard(makeSampleDashboard());
    window.helmetDashboard = { render: renderDashboard, showSample: () => renderDashboard(makeSampleDashboard()), setRange: days => setRange(days) };

    // ---- ภาพสด: camera card, location label and the trigger line ----
    // Hook for the backend: window.helmetView.setSource(urlOrMediaStream) shows the feed
    // (an MJPEG/still URL goes in an <img>, a MediaStream in the <video>); getLine()
    // returns the line in 0–1 coordinates of the frame. Detection is not wired up yet.
    const camCard = document.querySelector('.cam-card');
    if (camCard) {
        const camStage = document.getElementById('camStage');
        const camVideo = document.getElementById('camVideo');
        const camImg = document.getElementById('camImg');
        const camEmpty = document.getElementById('camEmpty');
        const camStatus = document.getElementById('camStatus');
        const camStatusText = document.getElementById('camStatusText');
        const camName = document.getElementById('camName');
        const camNameInput = document.getElementById('camNameInput');
        const camChipText = document.getElementById('camChipText');
        const camEdit = document.getElementById('camEdit');
        const camReset = document.getElementById('camReset');
        const camLabel = document.getElementById('camLineLabel');
        const lineEls = ['camLineHit', 'camLineGlow', 'camLinePath'].map(id => document.getElementById(id));
        const handles = [...camCard.querySelectorAll('.cam-handle')];

        const DEFAULT_LINE = { a: { x: 0.1, y: 0.65 }, b: { x: 0.9, y: 0.65 } };
        const DEFAULT_NAME = 'ประตูหน้าโรงเรียน';
        const load = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch (e) { return fallback; } };
        const save = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {} };
        let line = load('helmet-line', structuredClone(DEFAULT_LINE));
        let place = load('helmet-place', DEFAULT_NAME);
        const lineListeners = [];
        const placeListeners = [];
        const clamp01 = v => Math.min(1, Math.max(0, v));

        function renderLine() {
            lineEls.forEach(el => {
                el.setAttribute('x1', line.a.x * 100); el.setAttribute('y1', line.a.y * 100);
                el.setAttribute('x2', line.b.x * 100); el.setAttribute('y2', line.b.y * 100);
            });
            handles.forEach(h => {
                const p = line[h.dataset.end];
                h.style.setProperty('--x', `${p.x * 100}%`);
                h.style.setProperty('--y', `${p.y * 100}%`);
            });
            camLabel.style.setProperty('--mid-x', `${(line.a.x + line.b.x) * 50}%`);
            camLabel.style.setProperty('--mid-y', `${(line.a.y + line.b.y) * 50}%`);
            camReset.disabled = JSON.stringify(line) === JSON.stringify(DEFAULT_LINE);
        }

        function commitLine() {
            save('helmet-line', line);
            lineListeners.forEach(fn => fn(structuredClone(line)));
        }

        function renderPlace() {
            camName.textContent = place;
            camChipText.textContent = place;
        }

        // pointer → 0–1 frame coordinates
        const toFrame = e => {
            const r = camStage.getBoundingClientRect();
            return { x: clamp01((e.clientX - r.left) / r.width), y: clamp01((e.clientY - r.top) / r.height) };
        };

        handles.forEach(h => {
            h.addEventListener('pointerdown', e => {
                e.preventDefault();
                h.setPointerCapture(e.pointerId);
                h.classList.add('dragging');
                h.focus({ preventScroll: true });
            });
            h.addEventListener('pointermove', e => {
                if (!h.hasPointerCapture(e.pointerId)) return;
                line[h.dataset.end] = toFrame(e);
                renderLine();
            });
            const end = e => {
                if (!h.classList.contains('dragging')) return;
                h.classList.remove('dragging');
                commitLine();
            };
            h.addEventListener('pointerup', end);
            h.addEventListener('pointercancel', end);
            // keyboard: arrows nudge 0.5% (Shift: 5%)
            h.addEventListener('keydown', e => {
                const step = e.shiftKey ? 0.05 : 0.005;
                const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
                if (!d) return;
                e.preventDefault();
                const p = line[h.dataset.end];
                line[h.dataset.end] = { x: clamp01(p.x + d[0]), y: clamp01(p.y + d[1]) };
                renderLine();
                commitLine();
            });
        });

        // drag the line itself to move it without changing its angle
        const hit = lineEls[0];
        let moveFrom = null;
        hit.addEventListener('pointerdown', e => {
            e.preventDefault();
            hit.setPointerCapture(e.pointerId);
            moveFrom = { p: toFrame(e), line: structuredClone(line) };
        });
        hit.addEventListener('pointermove', e => {
            if (!moveFrom) return;
            const p = toFrame(e);
            const o = moveFrom.line;
            // keep both ends inside the frame
            const dx = Math.min(1 - Math.max(o.a.x, o.b.x), Math.max(-Math.min(o.a.x, o.b.x), p.x - moveFrom.p.x));
            const dy = Math.min(1 - Math.max(o.a.y, o.b.y), Math.max(-Math.min(o.a.y, o.b.y), p.y - moveFrom.p.y));
            line = { a: { x: o.a.x + dx, y: o.a.y + dy }, b: { x: o.b.x + dx, y: o.b.y + dy } };
            renderLine();
        });
        const endMove = () => { if (moveFrom) { moveFrom = null; commitLine(); } };
        hit.addEventListener('pointerup', endMove);
        hit.addEventListener('pointercancel', endMove);

        // แก้ไข ⇄ เสร็จสิ้น: handles and the name field appear together
        function setEditing(on) {
            camCard.classList.toggle('editing', on);
            camEdit.textContent = on ? 'เสร็จสิ้น' : 'แก้ไข';
            camEdit.setAttribute('aria-pressed', String(on));
            camReset.hidden = !on;
            handles.forEach(h => { h.tabIndex = on ? 0 : -1; });
            camName.hidden = on;
            camNameInput.hidden = !on;
            if (on) {
                camNameInput.value = place;
                camNameInput.focus();
                camNameInput.select();
            } else {
                const before = place;
                place = camNameInput.value.trim() || DEFAULT_NAME;
                save('helmet-place', place);
                renderPlace();
                if (place !== before) placeListeners.forEach(fn => fn(place));
            }
        }
        camEdit.addEventListener('click', () => setEditing(!camCard.classList.contains('editing')));
        camNameInput.addEventListener('input', () => { camChipText.textContent = camNameInput.value.trim() || DEFAULT_NAME; });
        camNameInput.addEventListener('keydown', e => {
            if (e.key === 'Enter') { e.preventDefault(); setEditing(false); camEdit.focus(); }
        });
        camReset.addEventListener('click', () => {
            line = structuredClone(DEFAULT_LINE);
            renderLine();
            commitLine();
        });

        // the pill and the empty frame follow both the feed and the camera link in helmetSystem
        const camEmptyTitle = camEmpty.querySelector('.cam-empty-title');
        let feedLive = false;
        function renderCamStatus() {
            const link = window.helmetSystem ? helmetSystem.get().camera : 'connected';
            let state, text;
            if (camStage.classList.contains('is-waiting') && link === 'connected') { state = 'loading'; text = 'กำลังโหลด'; }
            else if (link === 'reconnecting') { state = 'reconnecting'; text = 'กำลังเชื่อมต่อใหม่'; }
            else if (link !== 'connected' || !feedLive) { state = 'offline'; text = 'ไม่มีสัญญาณ'; }
            else { state = 'live'; text = 'สด'; }
            camStatus.dataset.state = state;
            camStatusText.textContent = text;
            camEmpty.hidden = feedLive && link === 'connected';
            camEmptyTitle.textContent = link === 'reconnecting' ? 'กำลังเชื่อมต่อกล้องใหม่…' : 'ยังไม่ได้เชื่อมต่อกล้อง';
        }
        function setLive(live) {
            feedLive = live;
            renderCamStatus();
        }

        // AI overlay switch
        const camOverlay = document.getElementById('camOverlay');
        if (window.helmetSystem) {
            helmetSystem.subscribe(state => {
                if (camOverlay) camOverlay.checked = !!state.overlay;
                camCard.classList.toggle('no-overlay', !state.overlay);
                renderCamStatus();
            });
            camOverlay?.addEventListener('change', () => helmetSystem.command('overlay', camOverlay.checked));
        }

        function setSource(src) {
            camStage.classList.toggle('is-waiting', !!src && !feedLive);
            renderCamStatus();
            camVideo.hidden = true;
            camVideo.srcObject = null;
            const clearImg = () => { camImg.hidden = true; camImg.onload = camImg.onerror = null; camImg.removeAttribute('src'); };
            if (!src) { clearImg(); setLive(false); return; }
            if (typeof MediaStream !== 'undefined' && src instanceof MediaStream) {
                clearImg();
                camVideo.srcObject = src;
                camVideo.hidden = false;
                camVideo.play?.().catch(() => {});
                setLive(true);
            } else {
                // a new URL for the same <img> swaps in place, so refreshed stills don't flicker
                camImg.onload = () => { camStage.classList.remove('is-waiting'); camImg.hidden = false; setLive(true); };
                camImg.onerror = () => { camStage.classList.remove('is-waiting'); camImg.hidden = true; setLive(false); };
                camImg.src = String(src);
            }
        }

        renderLine();
        renderPlace();
        setLive(false);
        window.helmetView = {
            setSource,
            getLine: () => structuredClone(line),
            onLineChange: fn => lineListeners.push(fn),
            // apply the line the detection system already uses (no echo back to listeners)
            setLine(next) {
                const ok = p => p && Number.isFinite(p.x) && Number.isFinite(p.y);
                if (!next || !ok(next.a) || !ok(next.b) || camCard.classList.contains('editing')) return;
                const clamp = v => Math.min(1, Math.max(0, v));
                line = { a: { x: clamp(next.a.x), y: clamp(next.a.y) }, b: { x: clamp(next.b.x), y: clamp(next.b.y) } };
                save('helmet-line', line);
                renderLine();
            },
            onPlaceChange: fn => placeListeners.push(fn),
            setPlace(name) {
                if (!name || camCard.classList.contains('editing')) return;
                place = String(name);
                save('helmet-place', place);
                renderPlace();
            },
        };
    }
});
