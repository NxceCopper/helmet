// ---- ตั้งค่า › บัญชี: who is signed in, change password, sign out ----
// Shown only when the page came from the server (there is no account without one).
function startHelmetAccount() {
    const $ = id => document.getElementById(id);
    const card = $('accountCard');
    if (!card) return;
    const toast = (t, k) => window.helmetToast?.(t, k);
    const api = () => window.helmetApi;

    const sheet = $('pwSheet');
    const form = $('pwForm');
    const cur = $('pwCurrent');
    const next = $('pwNew');
    const confirm = $('pwConfirm');
    const err = $('pwError');
    const save = $('pwSave');
    let returnFocus = null;

    window.helmetAccess?.ready.then(me => {
        if (!me) return;
        if (me.username) {
            $('accountName').textContent = me.username;
            $('pwUser').value = me.username;   // lets password managers file the new password correctly
        } else {
            // login is switched off and nobody signed in: offer to sign in for more
            card.querySelector('.setting-desc').textContent = 'ดูในฐานะผู้เยี่ยมชม เข้าสู่ระบบเพื่อใช้สิทธิ์ของบัญชี';
            $('pwOpen').hidden = true;
            $('logoutBtn').hidden = true;
            $('loginLink').hidden = false;
        }
        card.hidden = false;
    });

    // ---------- sign out ----------
    $('logoutBtn').addEventListener('click', async () => {
        try { await api().call('api/logout', { method: 'POST', body: {} }); } catch { /* signed out anyway below */ }
        location.replace('login.html');
    });

    // ---------- change password ----------
    function clear() {
        [cur, next, confirm].forEach(i => { i.value = ''; i.setAttribute('aria-invalid', 'false'); });
        err.hidden = true;
        err.textContent = '';
    }
    function fail(text, field) {
        err.textContent = text;
        err.hidden = false;
        if (field) { field.setAttribute('aria-invalid', 'true'); field.focus(); }
    }

    $('pwOpen').addEventListener('click', e => {
        returnFocus = e.currentTarget;
        clear();
        sheet.showModal();
        sheet.classList.add('is-open');
        cur.focus();
    });
    const close = () => { sheet.classList.remove('is-open'); sheet.close(); };
    $('pwCancel').addEventListener('click', close);
    sheet.addEventListener('click', e => { if (e.target === sheet) close(); });
    // passwords never outlive the sheet
    sheet.addEventListener('close', () => { clear(); returnFocus?.focus(); });
    [cur, next, confirm].forEach(i => i.addEventListener('input', () => { i.setAttribute('aria-invalid', 'false'); err.hidden = true; }));

    form.addEventListener('submit', async e => {
        e.preventDefault();
        [cur, next, confirm].forEach(i => i.setAttribute('aria-invalid', 'false'));
        if (!cur.value) return fail('ใส่รหัสผ่านปัจจุบัน', cur);
        if (next.value.length < 8) return fail('รหัสผ่านใหม่ต้องยาวอย่างน้อย 8 ตัวอักษร', next);
        if (next.value === cur.value) return fail('รหัสผ่านใหม่ต้องไม่ซ้ำกับรหัสเดิม', next);
        if (next.value !== confirm.value) return fail('รหัสผ่านใหม่ทั้งสองช่องไม่ตรงกัน', confirm);
        save.disabled = true;
        try {
            await api().call('api/password', { method: 'POST', body: { current: cur.value, new: next.value } });
            close();
            toast('เปลี่ยนรหัสผ่านแล้ว');
        } catch (error) {
            cur.value = '';
            fail(api().explain(error), cur);
        } finally {
            save.disabled = false;
        }
    });
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startHelmetAccount);
else startHelmetAccount();
