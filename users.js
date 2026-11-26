// ---- ตั้งค่า › ผู้ใช้และสิทธิ์: accounts, their permissions, and whether login is required ----
// Only shown with the "users" permission; the server checks it again on every call.
function startHelmetUsers() {
    const $ = id => document.getElementById(id);
    const list = $('usersList');
    if (!list) return;
    const toast = (t, k) => window.helmetToast?.(t, k);
    const api = () => window.helmetApi;

    const PERM_NAMES = {
        dashboard: 'แดชบอร์ด', view: 'ภาพสด', history: 'ข้อมูลย้อนหลัง', config: 'ตั้งค่า', users: 'จัดการผู้ใช้', developer: 'นักพัฒนา',
    };
    const PRESETS = {
        user: ['dashboard', 'view'],
        admin: ['dashboard', 'view', 'history', 'config', 'users', 'developer'],
    };

    const els = {
        add: $('usersAdd'), loginReq: $('loginRequired'), loginDesc: $('loginReqDesc'), guest: $('guestPerms'),
        sheet: $('userSheet'), form: $('userForm'), title: $('userSheetTitle'), cancel: $('userCancel'), save: $('userSave'),
        name: $('ufName'), pass: $('ufPass'), error: $('ufError'), perms: $('ufPerms'), del: $('ufDelete'),
    };
    const permBoxes = [...els.perms.querySelectorAll('input[type=checkbox]')];
    const guestBoxes = [...els.guest.querySelectorAll('input[type=checkbox]')];

    let users = [];
    let access = { loginRequired: true, guestPermissions: [] };
    let editing = null;
    let me = null;
    let returnFocus = null;
    let deleteArmed = false;
    let deleteTimer = null;
    const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    async function load() {
        try {
            const d = await api().call('api/users');
            users = d.items || [];
            access = d.access || access;
            render();
        } catch (err) {
            toast(`โหลดรายชื่อผู้ใช้ไม่สำเร็จ · ${api().explain(err)}`, 'error');
            render();   // clear the placeholder rows
        }
    }

    // ---------- list + login switch ----------
    function roleOf(perms) {
        const set = new Set(perms);
        if (PRESETS.admin.every(p => set.has(p))) return 'ผู้ดูแล';
        if (set.size === 2 && PRESETS.user.every(p => set.has(p))) return 'ผู้ใช้';
        return 'กำหนดเอง';
    }

    function render() {
        list.innerHTML = users.map(u => `<li><button type="button" class="cams-row user-row" data-name="${esc(u.username)}">
<span class="user-avatar" aria-hidden="true">${esc(u.username.slice(0, 1).toUpperCase())}</span>
<span class="cams-text"><span class="cams-name">${esc(u.username)}${u.username === me?.username ? ' <span class="user-you">(คุณ)</span>' : ''}</span>
<span class="cams-sub">${roleOf(u.permissions)} · ${u.permissions.map(p => PERM_NAMES[p]).join(', ')}</span></span>
<svg class="cams-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>
</button></li>`).join('');

        els.loginReq.checked = !!access.loginRequired;
        els.guest.hidden = !!access.loginRequired;
        guestBoxes.forEach(b => { b.checked = (access.guestPermissions || []).includes(b.value); });
        els.loginDesc.textContent = access.loginRequired
            ? 'ทุกคนต้องใส่ชื่อผู้ใช้และรหัสผ่านก่อนเห็นข้อมูล'
            : 'ปิดอยู่ · ใครในเครือข่ายก็เปิดดูได้ตามที่เลือกด้านล่าง';
    }

    list.addEventListener('click', e => {
        const row = e.target.closest('.user-row');
        if (row) openSheet(users.find(u => u.username === row.dataset.name) || null, row);
    });
    els.add.addEventListener('click', () => openSheet(null, els.add));

    async function saveAccess(next) {
        const before = { ...access };
        access = next;
        render();
        try {
            const d = await api().call('api/access', { method: 'POST', body: next });
            access = d.access;
            render();
            toast(access.loginRequired ? 'เปิดหน้าเข้าสู่ระบบแล้ว' : 'ปิดหน้าเข้าสู่ระบบแล้ว ผู้เยี่ยมชมเห็นได้ตามที่เลือก');
        } catch (err) {
            access = before;   // put the switch back to what the server really has
            render();
            toast(`บันทึกไม่สำเร็จ · ${api().explain(err)}`, 'error');
        }
    }
    els.loginReq.addEventListener('change', () => {
        const loginRequired = els.loginReq.checked;
        // switching login off starts from "see the dashboard and live view", never from nothing
        const guestPermissions = access.guestPermissions?.length ? access.guestPermissions : ['dashboard', 'view'];
        saveAccess({ loginRequired, guestPermissions });
    });
    guestBoxes.forEach(b => b.addEventListener('change', () => {
        const guestPermissions = guestBoxes.filter(x => x.checked).map(x => x.value);
        if (!guestPermissions.length) {
            b.checked = true;
            toast('ผู้เยี่ยมชมต้องเห็นได้อย่างน้อย 1 อย่าง หรือเปิด “ต้องเข้าสู่ระบบ” แทน', 'error');
            return;
        }
        saveAccess({ loginRequired: false, guestPermissions });
    }));

    // ---------- sheet ----------
    function setPerms(perms) { permBoxes.forEach(b => { b.checked = perms.includes(b.value); }); }
    const readPerms = () => permBoxes.filter(b => b.checked).map(b => b.value);

    els.perms.closest('.cam-sheet-body').querySelectorAll('[data-preset]').forEach(btn =>
        btn.addEventListener('click', () => setPerms(PRESETS[btn.dataset.preset])));

    function showError(text, field) {
        els.error.textContent = text;
        els.error.hidden = !text;
        [els.name, els.pass].forEach(f => f.setAttribute('aria-invalid', String(f === field)));
        field?.focus();
    }

    function openSheet(user, from) {
        editing = user;
        returnFocus = from;
        els.title.textContent = user ? `แก้ไข ${user.username}` : 'เพิ่มผู้ใช้';
        els.name.value = user ? user.username : '';
        els.name.readOnly = !!user;
        els.name.closest('.field').classList.toggle('is-readonly', !!user);
        els.pass.value = '';
        els.pass.placeholder = user ? 'ไม่เปลี่ยน (ใส่เพื่อตั้งใหม่)' : 'อย่างน้อย 8 ตัว';
        setPerms(user ? user.permissions : PRESETS.user);
        els.del.hidden = !user || user.username === me?.username;
        disarmDelete();
        showError('');
        els.sheet.showModal();
        els.sheet.classList.add('is-open');
        (user ? els.pass : els.name).focus();
    }
    const closeSheet = () => { els.sheet.classList.remove('is-open'); els.sheet.close(); };
    els.cancel.addEventListener('click', closeSheet);
    els.sheet.addEventListener('click', e => { if (e.target === els.sheet) closeSheet(); });
    els.sheet.addEventListener('close', () => {
        els.pass.value = '';   // a typed password never outlives the sheet
        disarmDelete();
        if (returnFocus && document.contains(returnFocus)) returnFocus.focus();
    });
    [els.name, els.pass].forEach(f => f.addEventListener('input', () => { if (!els.error.hidden) showError(''); }));

    els.form.addEventListener('submit', async e => {
        e.preventDefault();
        const name = els.name.value.trim();
        const password = els.pass.value;
        const permissions = readPerms();
        if (!editing) {
            if (!/^[A-Za-z0-9._-]{1,32}$/.test(name)) return showError('ชื่อผู้ใช้ใช้ได้เฉพาะ a–z, 0–9, จุด ขีด และขีดล่าง ไม่เกิน 32 ตัว', els.name);
            if (users.some(u => u.username.toLowerCase() === name.toLowerCase())) return showError('มีชื่อผู้ใช้นี้อยู่แล้ว', els.name);
            if (password.length < 8) return showError('ตั้งรหัสผ่านอย่างน้อย 8 ตัวอักษร', els.pass);
        } else if (password && password.length < 8) {
            return showError('รหัสผ่านใหม่ต้องยาวอย่างน้อย 8 ตัวอักษร', els.pass);
        }
        if (!permissions.length) return showError('เลือกสิทธิ์อย่างน้อย 1 อย่าง');
        if (editing && editing.username === me?.username && !permissions.includes('users')
            && !users.some(u => u.username !== me.username && u.permissions.includes('users'))) {
            return showError('ต้องมีผู้ใช้ที่จัดการผู้ใช้ได้อย่างน้อย 1 คน');
        }

        els.save.disabled = true;
        try {
            const body = { permissions };
            if (password) body.password = password;
            const d = editing
                ? await api().call(`api/users/${encodeURIComponent(editing.username)}`, { method: 'PUT', body })
                : await api().call('api/users', { method: 'POST', body: { ...body, username: name } });
            users = d.items || users;
            render();
            closeSheet();
            toast(editing ? `บันทึก ${editing.username} แล้ว${password ? ' · ต้องเข้าสู่ระบบใหม่ด้วยรหัสใหม่' : ''}` : `เพิ่ม ${name} แล้ว`);
            // changing your own permissions changes this page right away
            if (editing && editing.username === me?.username) window.helmetAccess?.refresh();
        } catch (err) {
            showError(api().explain(err));
        } finally {
            els.save.disabled = false;
            els.pass.value = '';
        }
    });

    // ---------- delete: second tap confirms ----------
    function disarmDelete() {
        deleteArmed = false;
        clearTimeout(deleteTimer);
        els.del.textContent = 'ลบผู้ใช้นี้';
        els.del.classList.remove('armed');
    }
    els.del.addEventListener('click', async () => {
        if (!editing) return;
        if (!deleteArmed) {
            deleteArmed = true;
            els.del.textContent = `แตะอีกครั้งเพื่อลบ ${editing.username}`;
            els.del.classList.add('armed');
            deleteTimer = setTimeout(disarmDelete, 4000);
            return;
        }
        const gone = editing.username;
        try {
            await api().call(`api/users/${encodeURIComponent(gone)}`, { method: 'DELETE' });
            users = users.filter(u => u.username !== gone);
            render();
            returnFocus = els.add;
            closeSheet();
            toast(`ลบ ${gone} แล้ว · ออกจากระบบทุกเครื่องของบัญชีนี้แล้ว`);
        } catch (err) {
            disarmDelete();
            showError(api().explain(err));
        }
    });

    window.helmetAccess?.ready.then(m => {
        me = m;
        if (window.helmetAccess.can('users')) load();
    });
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startHelmetUsers);
else startHelmetUsers();
