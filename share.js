// ---- QR card: two real codes ----
//   Wi-Fi โรงเรียน   this server's own address on the school network (from /api/share)
//   จากที่อื่น       the outside address set in Settings › นักพัฒนา (e.g. ngrok)
function startHelmetShare() {
    const $ = id => document.getElementById(id);
    const box = $('qrCode');
    if (!box || !window.helmetQR) return;
    const tabs = $('qrTabs');
    const tabBtns = [...tabs.querySelectorAll('[role=tab]')];
    const label = $('qrLabel');
    const urlBtn = $('qrUrl');
    const urlText = $('qrUrlText');
    const urlHint = $('qrUrlHint');

    const LABELS = {
        local: 'สแกนด้วยมือถือที่ต่อ Wi-Fi โรงเรียน',
        public: 'สแกนเพื่อเปิดจากที่ไหนก็ได้ผ่านอินเทอร์เน็ต',
    };
    let urls = { local: null, public: null };
    let current = 'local';

    function show(target) {
        current = urls[target] ? target : (urls.local ? 'local' : 'public');
        tabBtns.forEach((b, i) => {
            const on = b.dataset.target === current;
            b.setAttribute('aria-selected', String(on));
            b.tabIndex = on ? 0 : -1;
            if (on) tabs.style.setProperty('--seg-index', i);
        });
        const url = urls[current];
        if (!url) {
            box.innerHTML = '';
            label.textContent = 'ยังไม่มีที่อยู่สำหรับแชร์';
            urlBtn.hidden = true;
            return;
        }
        box.innerHTML = window.helmetQR.svg(url, { label: url });
        box.setAttribute('aria-label', `คิวอาร์โค้ดของ ${url}`);
        label.textContent = LABELS[current];
        urlText.textContent = url.replace(/^https?:\/\//, '');
        urlHint.textContent = 'แตะเพื่อคัดลอก';
        urlBtn.hidden = false;
    }

    tabBtns.forEach((b, i) => {
        b.addEventListener('click', () => show(b.dataset.target));
        b.addEventListener('keydown', e => {
            if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
            e.preventDefault();
            const next = tabBtns[(i + 1) % tabBtns.length];
            show(next.dataset.target);
            next.focus();
        });
    });

    let hintTimer = 0;
    urlBtn.addEventListener('click', async () => {
        const url = urls[current];
        clearTimeout(hintTimer);
        try {
            await navigator.clipboard.writeText(url);
            urlHint.textContent = 'คัดลอกแล้ว';
        } catch {
            // no clipboard (plain http on some phones): select the text so it can be copied by hand
            const range = document.createRange();
            range.selectNodeContents(urlText);
            const sel = getSelection();
            sel.removeAllRanges();
            sel.addRange(range);
            urlHint.textContent = 'กดค้างเพื่อคัดลอก';
        }
        hintTimer = setTimeout(() => { urlHint.textContent = 'แตะเพื่อคัดลอก'; }, 2000);
    });

    async function load() {
        try {
            const res = await fetch('api/share', { cache: 'no-store', credentials: 'same-origin' });
            if (res.ok) urls = await res.json();
        } catch { /* keep what we had */ }
        // without the server's answer, this page's own address is still a useful local code
        if (!urls.local && !urls.public && /^https?:$/.test(location.protocol)) urls.local = `${location.origin}/`;
        const both = !!(urls.local && urls.public);
        tabs.hidden = !both;
        show(current);
    }

    window.helmetShare = { reload: load };
    (window.helmetAccess ? window.helmetAccess.ready : Promise.resolve()).then(load);
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startHelmetShare);
else startHelmetShare();
