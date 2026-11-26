// Login page. The password goes to the server once and is cleared from the field right
// after; nothing about the account is kept in this page, its URL or browser storage.
// The server answers with an HttpOnly session cookie that scripts here cannot read.
(function () {
    const $ = id => document.getElementById(id);
    const form = $('loginForm');
    const user = $('username');
    const pass = $('password');
    const remember = $('remember');
    const reveal = $('reveal');
    const error = $('loginError');
    const submit = $('submit');
    const fields = form.querySelector('.login-fields');
    let waitTimer = null;

    requestAnimationFrame(() => requestAnimationFrame(() => document.documentElement.classList.remove('preload')));

    // only same-site paths: never bounce to another site after signing in
    function nextPath() {
        const n = new URLSearchParams(location.search).get('next') || '/';
        return /^\/(?!\/)[^\\\s]*$/.test(n) ? n : '/';
    }

    // keep "?next=" out of view once read, so nothing lingers in the address bar
    const target = nextPath();
    history.replaceState(null, '', location.pathname);

    user.focus();

    // login switched off by an admin: guests may look around without an account
    fetch('api/me', { cache: 'no-store', credentials: 'same-origin' })
        .then(r => { if (r.ok) document.getElementById('guestLink').hidden = false; })
        .catch(() => {});

    reveal.addEventListener('click', () => {
        const show = pass.type === 'password';
        pass.type = show ? 'text' : 'password';
        reveal.setAttribute('aria-pressed', String(show));
        reveal.setAttribute('aria-label', show ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน');
        pass.focus();
    });

    function showError(text) {
        error.textContent = text;
        error.hidden = !text;
        fields.classList.toggle('invalid', !!text);
        if (text) {
            form.classList.remove('shake');
            void form.offsetWidth;
            form.classList.add('shake');
        }
    }
    [user, pass].forEach(i => i.addEventListener('input', () => { if (!waitTimer) showError(''); }));

    function waitOut(seconds) {
        clearInterval(waitTimer);
        let left = seconds;
        submit.disabled = true;
        const tick = () => {
            if (left <= 0) {
                clearInterval(waitTimer);
                waitTimer = null;
                submit.disabled = false;
                showError('');
                pass.focus();
                return;
            }
            error.textContent = `ลองผิดหลายครั้ง รอ ${left} วินาทีแล้วลองใหม่`;
            left--;
        };
        showError(`ลองผิดหลายครั้ง รอ ${left} วินาทีแล้วลองใหม่`);
        waitTimer = setInterval(tick, 1000);
        tick();
    }

    form.addEventListener('submit', async e => {
        e.preventDefault();
        if (submit.disabled) return;
        const username = user.value.trim();
        const password = pass.value;
        if (!username || !password) {
            showError(!username ? 'ใส่ชื่อผู้ใช้' : 'ใส่รหัสผ่าน');
            (!username ? user : pass).focus();
            return;
        }
        submit.disabled = true;
        submit.classList.add('busy');
        let res;
        try {
            res = await fetch('api/login', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'same-origin',
                cache: 'no-store',
                body: JSON.stringify({ username, password, remember: remember.checked }),
            });
        } catch {
            res = null;
        }
        // the password leaves memory the moment the answer is in, right or wrong
        pass.value = '';
        pass.type = 'password';
        reveal.setAttribute('aria-pressed', 'false');
        submit.classList.remove('busy');

        if (res && res.ok) {
            location.replace(target);
            return;
        }
        submit.disabled = false;
        let data = {};
        try { data = await res.json(); } catch { /* not JSON */ }
        if (res && res.status === 429 && data.retryAfter) { waitOut(data.retryAfter); return; }
        showError(!res ? 'ติดต่อเซิร์ฟเวอร์ไม่ได้ ตรวจว่าอยู่ใน Wi-Fi ของโรงเรียน' : data.error || 'เข้าสู่ระบบไม่สำเร็จ');
        pass.focus();
    });
})();
