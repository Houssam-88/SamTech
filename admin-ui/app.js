const API = '';
let token = localStorage.getItem('token') || null;
let currentCashSummary = null;
let lowStockCount = 0;
let cachedSales = [];
let cachedCustomers = [];
let pendingRequests = 0;
let appDialogResolver = null;
let storeName = 'SamTech';
let invoiceRequests = [];
let selectedInvoiceRequest = null;
let invoiceBadgeTimer = null;

function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>\"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '\"': '&quot;', "'": '&#39;' }[char]));
}

function applyStoreName(name) {
    storeName = String(name || '').trim() || 'SamTech';
    ['salesStoreName', 'reportsStoreName', 'cashStoreName'].forEach(id => {
        const element = document.getElementById(id);
        if (element) element.textContent = storeName;
    });
}

async function loadStoreBrand() {
    try {
        const store = await apiCall('/api/settings/store');
        applyStoreName(store.name);
        if (store.language && store.language !== currentLang) {
            localStorage.setItem('language', store.language);
            await loadLanguage(store.language);
        }
    } catch (e) {}
}

function showToast(msg, type = 'success') {
    const toast = document.getElementById('toast');
    toast.textContent = msg;
    toast.className = 'toast show ' + type;
    setTimeout(() => toast.className = 'toast', 3000);
}

async function apiCall(path, method = 'GET', body = null) {
    pendingRequests++;
    document.getElementById('globalLoading')?.classList.add('visible');
    const opts = { method, headers: { 'Content-Type': 'application/json' } };
    if (token) opts.headers['Authorization'] = 'Bearer ' + token;
    if (body) opts.body = JSON.stringify(body);
    try {
        const res = await fetch(API + path, opts);
        if (res.status === 401) { logout(); throw new Error('Unauthorized'); }
        const responseText = await res.text();
        let data;
        try { data = JSON.parse(responseText); }
        catch (parseError) {
            console.error('Non-JSON API response', { method, path, status: res.status, body: responseText.slice(0, 180) });
            throw new Error(`رد الخادم ليس JSON للمسار ${method} ${path} (HTTP ${res.status}). إذا حدّثت البرنامج للتو، أعد تشغيل الخادم.`);
        }
        if (!res.ok) {
            const errorKey = data.error || 'Error';
            const translatedError = t(errorKey);
            const error = new Error(translatedError && translatedError !== errorKey ? translatedError : errorKey);
            error.code = errorKey;
            error.details = data.details || '';
            throw error;
        }
        return data;
    } finally {
        pendingRequests = Math.max(0, pendingRequests - 1);
        if (!pendingRequests) document.getElementById('globalLoading')?.classList.remove('visible');
    }
}

function finishAppDialog(result) {
    const modal = document.getElementById('appDialogModal');
    if (appDialogResolver) {
        const inputVisible = document.getElementById('appDialogInputGroup').style.display !== 'none';
        const input = document.getElementById('appDialogInput');
        if (result === 'accept' && inputVisible && (!input.value || Number(input.value) < Number(input.min))) {
            input.focus();
            return;
        }
        modal?.classList.remove('active');
        appDialogResolver(result === 'accept' ? (inputVisible ? input.value : true) : null);
        appDialogResolver = null;
    } else modal?.classList.remove('active');
}

function showAppDialog({ title, message, input = false, value = '', min = 1 }) {
    const modal = document.getElementById('appDialogModal');
    document.getElementById('appDialogTitle').textContent = title;
    document.getElementById('appDialogMessage').textContent = message;
    const group = document.getElementById('appDialogInputGroup');
    const field = document.getElementById('appDialogInput');
    group.style.display = input ? 'block' : 'none';
    field.value = value;
    field.min = min;
    modal.classList.add('active');
    if (input) setTimeout(() => field.focus(), 0);
    return new Promise(resolve => { appDialogResolver = resolve; });
}

function confirmDialog(message) {
    return showAppDialog({ title: t('confirm_title'), message });
}

async function requestQuantity(message, initialValue = 1) {
    const value = await showAppDialog({ title: t('enter_quantity'), message, input: true, value: initialValue });
    return value === null ? null : Math.max(0, parseInt(value, 10) || 0);
}

async function checkActivation() {
    try {
        const res = await fetch('/api/license/status');
        const data = await res.json();
        if (data.activated) return true;
        if (data.expired) {
            document.getElementById('activationError').textContent = 'License expired.';
            document.getElementById('activationError').style.display = 'block';
        } else if (data.error === 'machine_mismatch') {
            document.getElementById('activationError').textContent = data.message;
            document.getElementById('activationError').style.display = 'block';
        }
    } catch (e) {}
    document.getElementById('loginScreen').style.display = 'none';
    document.getElementById('activationScreen').style.display = 'flex';
    return false;
}

async function activateProgram() {
    const key = document.getElementById('activationKey').value.trim();
    const errEl = document.getElementById('activationError');
    errEl.style.display = 'none';
    try {
        const res = await fetch('/api/license/activate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ key })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Invalid key');
        document.getElementById('activationScreen').style.display = 'none';
        document.getElementById('loginScreen').style.display = 'flex';
        showToast(t('activate_success'));
    } catch (e) {
        errEl.textContent = e.message;
        errEl.style.display = 'block';
    }
}

document.getElementById('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = document.getElementById('loginEmail').value;
    const password = document.getElementById('loginPassword').value;
    try {
        const data = await apiCall('/api/auth/owner-login', 'POST', { email, password });
        token = data.token;
        localStorage.setItem('token', token);
        localStorage.setItem('userName', data.user.name);
        showApp();
        showToast(t('welcome') + ' ' + data.user.name);
    } catch (err) { showToast(err.message, 'error'); }
});

function logout() {
    if (invoiceBadgeTimer) clearInterval(invoiceBadgeTimer);
    invoiceBadgeTimer = null;
    token = null;
    localStorage.removeItem('token');
    document.getElementById('loginScreen').style.display = 'flex';
    document.getElementById('appLayout').classList.remove('active');
}

document.getElementById('logoutBtn').addEventListener('click', logout);

function showApp() {
    document.getElementById('loginScreen').style.display = 'none';
    document.getElementById('appLayout').classList.add('active');
    loadDashboard(); loadProducts(); loadSellers(); loadSales(); loadCustomers(); loadLowStock(); loadStoreBrand();
    loadInvoiceRequestBadge();
    if (invoiceBadgeTimer) clearInterval(invoiceBadgeTimer);
    invoiceBadgeTimer = setInterval(async () => {
        await loadInvoiceRequestBadge();
        if (document.getElementById('page-invoiceRequests')?.style.display !== 'none') loadInvoiceRequests();
    }, 10000);
}

document.querySelectorAll('.sidebar nav a[data-page]').forEach(link => {
    link.addEventListener('click', () => {
        document.querySelectorAll('.sidebar nav a').forEach(a => a.classList.remove('active'));
        link.classList.add('active');
        const page = link.dataset.page;
        document.querySelectorAll('.page').forEach(p => p.style.display = 'none');
        document.getElementById('page-' + page).style.display = 'block';
        if (page === 'dashboard') loadDashboard();
        if (page === 'products') loadProducts();
        if (page === 'inventory') loadInventory();
        if (page === 'sellers') { loadSellers(); loadMobileConnect(); }
        if (page === 'invoiceRequests') loadInvoiceRequests();
        if (page === 'customers') loadCustomers();
        if (page === 'sales') loadSales();
        if (page === 'reports') loadReports();
        if (page === 'cashclosing') loadCashClosingPage();
        if (page === 'settings') loadSettings();
    });
});

async function loadDashboard() {
    try {
        const products = await apiCall('/api/products');
        const sales = await apiCall('/api/sales/all');
        const sellers = await apiCall('/api/sellers');
        const activeSales = sales.filter(s => s.status !== 'cancelled');
        document.getElementById('statProducts').textContent = products.length;
        document.getElementById('statSales').textContent = activeSales.length;
        document.getElementById('statRevenue').textContent = 'R$ ' + activeSales.reduce((s, x) => s + x.total, 0).toFixed(2);
        document.getElementById('statSellers').textContent = sellers.filter(s => s.active).length;
        document.getElementById('statLowStock').textContent = lowStockCount;
        await loadLowStock();
    } catch (e) { console.error(e); }
}

async function loadLowStock() {
    try {
        const items = await apiCall('/api/inventory/low-stock');
        lowStockCount = items.length;
        document.getElementById('statLowStock').textContent = items.length;
        
        const badge = document.getElementById('lowStockBadge');
        if (items.length > 0) {
            badge.textContent = items.length;
            badge.style.display = 'inline-block';
        } else {
            badge.style.display = 'none';
        }
        
        const alert = document.getElementById('lowStockAlert');
        if (items.length > 0) {
            alert.style.display = 'block';
            document.getElementById('lowStockList').innerHTML = items.map(p => `
                <div style="display:flex;justify-content:space-between;padding:10px 0;border-bottom:1px solid #FECACA;align-items:center">
                    <div style="display:flex;align-items:center;gap:10px">
                        ${p.image_url ? `<img src="${p.image_url}" style="width:40px;height:40px;object-fit:cover;border-radius:6px">` : ''}
                        <div>
                            <strong>${p.name}</strong>
                            ${p.brand ? `<div style="font-size:12px;color:#7A6A5F">${p.brand}</div>` : ''}
                        </div>
                    </div>
                    <div style="color:#E53935;font-weight:700">${p.quantity_full} / ${p.min_stock}</div>
                </div>
            `).join('');
        } else {
            alert.style.display = 'none';
        }
    } catch (e) { console.error(e); }
}

async function loadProducts() {
    try {
        const all = await apiCall('/api/products');
        const parents = all.filter(p => !p.parent_id);
        const tbody = document.getElementById('productsTable');
        tbody.innerHTML = parents.map(p => {
            const kids = all.filter(c => c.parent_id === p.id);
            const kidsLabel = kids.length > 0 ? ` <span style="color:#D4A574;font-size:12px">(${kids.length} ${t('subtypes')})</span>` : '';
            return `
                <tr>
                    <td>${p.name}${kidsLabel}</td>
                    <td>${p.brand || '-'}</td>
                    <td>R$ ${(p.price_sell || 0).toFixed(2)}</td>
                    <td>R$ ${(p.price_wholesale || p.price_sell || 0).toFixed(2)}</td>
                    <td>${p.quantity_full || 0}</td>
                    <td>
                        <button class="btn btn-sm btn-primary" onclick='openProductModal(${JSON.stringify(p)})'>${t('edit')}</button>
                        <button class="btn btn-sm btn-danger" onclick="deleteProduct(${p.id})">${t('delete')}</button>
                    </td>
                </tr>
                ${kids.map(k => `
                    <tr style="background:#FAF6F2">
                        <td style="padding-inline-start:40px">↳ ${k.name}</td>
                        <td>${k.brand || '-'}</td>
                        <td>R$ ${(k.price_sell || 0).toFixed(2)}</td>
                        <td>R$ ${(k.price_wholesale || k.price_sell || 0).toFixed(2)}</td>
                        <td>${k.quantity_full || 0}</td>
                        <td>
                            <button class="btn btn-sm btn-primary" onclick='openProductModal(${JSON.stringify(k)})'>${t('edit')}</button>
                            <button class="btn btn-sm btn-danger" onclick="deleteProduct(${k.id})">${t('delete')}</button>
                        </td>
                    </tr>
                `).join('')}
            `;
        }).join('');
    } catch (e) { showToast(e.message, 'error'); }
}

async function openProductModal(product = null) {
    document.getElementById('productModalTitle').textContent = product ? t('edit') : t('add_product');
    document.getElementById('productId').value = product?.id || '';
    document.getElementById('productName').value = product?.name || '';
    document.getElementById('productBrand').value = product?.brand || '';
    let barcodeInput = document.getElementById('productBarcode');
    if (!barcodeInput) {
        const barcodeGroup = document.createElement('div');
        barcodeGroup.className = 'form-group';
        barcodeGroup.innerHTML = `<label for="productBarcode">${t('barcode')}</label><input type="text" id="productBarcode" autocomplete="off">`;
        document.getElementById('productBrand').parentElement.insertAdjacentElement('afterend', barcodeGroup);
        barcodeInput = document.getElementById('productBarcode');
    }
    barcodeInput.value = product?.barcode || '';
    document.getElementById('productPrice').value = product?.price_sell || '';
    document.getElementById('productWholesalePrice').value = product?.price_wholesale || product?.price_sell || '';
    document.getElementById('productCost').value = product?.price_cost || '';
    document.getElementById('productQuantity').value = product?.quantity_full || 0;
    document.getElementById('productMinStock').value = product?.min_stock || 5;
    document.getElementById('productImageUrl').value = product?.image_url || '';
    document.getElementById('productImagePreview').innerHTML = product?.image_url ? `<img src="${product.image_url}" style="max-width:120px;border-radius:8px">` : '';
    try {
        const products = await apiCall('/api/products');
        const parents = products.filter(p => !p.parent_id && p.id !== product?.id);
        const select = document.getElementById('productParent');
        select.innerHTML = '<option value="">—</option>' +
            parents.map(p => `<option value="${p.id}" ${product?.parent_id === p.id ? 'selected' : ''}>${p.name}</option>`).join('');
        let parentHelp = select.parentElement.querySelector('.field-help');
        if (!parentHelp) {
            parentHelp = document.createElement('small');
            parentHelp.className = 'field-help';
            select.insertAdjacentElement('afterend', parentHelp);
        }
        parentHelp.textContent = t('parent_product_help');
    } catch (e) {}
    document.getElementById('productModal').classList.add('active');
}

async function uploadProductImage(input) {
    if (!input.files || !input.files[0]) return;
    const formData = new FormData();
    formData.append('image', input.files[0]);
    try {
        const res = await fetch('/api/products/upload-image', {
            method: 'POST',
            headers: { 'Authorization': 'Bearer ' + token },
            body: formData
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error);
        document.getElementById('productImageUrl').value = data.url;
        document.getElementById('productImagePreview').innerHTML = `<img src="${data.url}" style="max-width:120px;border-radius:8px">`;
        showToast(t('upload_success'));
    } catch (e) { showToast(e.message, 'error'); }
}

async function saveProduct() {
    const id = document.getElementById('productId').value;
    const minStock = parseInt(document.getElementById('productMinStock').value) || 5;
    const body = {
        name: document.getElementById('productName').value,
        brand: document.getElementById('productBrand').value,
        barcode: document.getElementById('productBarcode').value.trim(),
        parent_id: document.getElementById('productParent').value ? parseInt(document.getElementById('productParent').value) : null,
        image_url: document.getElementById('productImageUrl').value || null,
        price_sell: parseFloat(document.getElementById('productPrice').value) || 0,
        price_wholesale: parseFloat(document.getElementById('productWholesalePrice').value) || 0,
        price_cost: parseFloat(document.getElementById('productCost').value) || 0,
        quantity_full: parseInt(document.getElementById('productQuantity').value) || 0,
        min_stock: minStock
    };
    try {
        if (id) {
            await apiCall('/api/products/' + id, 'PUT', body);
            await apiCall('/api/inventory/' + id + '/min-stock', 'PUT', { min_stock: minStock });
        } else {
            await apiCall('/api/products', 'POST', body);
        }
        closeModal('productModal'); loadProducts(); loadLowStock(); showToast(t('save_success'));
    } catch (e) { showToast(e.message, 'error'); }
}

async function deleteProduct(id) {
    if (!await confirmDialog(t('confirm_delete'))) return;
    try {
        await apiCall('/api/products/' + id, 'DELETE');
        loadProducts(); loadLowStock(); showToast(t('delete_success'));
    } catch (e) { showToast(e.message, 'error'); }
}

async function loadInventory() {
    try {
        const products = await apiCall('/api/products');
        const tbody = document.getElementById('inventoryTable');
        tbody.innerHTML = products.map(p => {
            const isLow = (p.quantity_full || 0) <= (p.min_stock || 5);
            return `
                <tr style="${isLow ? 'background:#FEF2F2' : ''}">
                    <td>${isLow ? '⚠️ ' : ''}${p.name}</td>
                    <td style="${isLow ? 'color:#E53935;font-weight:700' : ''}">${p.quantity_full || 0}</td>
                    <td>${p.quantity_open || 0}</td>
                    <td>
                        <input type="number" value="${p.min_stock || 5}" style="width:70px;padding:6px;border:2px solid #E5DDD5;border-radius:6px;font-family:inherit"
                            onchange="updateMinStock(${p.id}, this.value)">
                    </td>
                    <td>
                        <button class="btn btn-sm btn-success" onclick="addStock(${p.id})">+ ${t('add')}</button>
                        <button class="btn btn-sm btn-primary" onclick="openBox(${p.id})">${t('open_box')}</button>
                    </td>
                </tr>
            `;
        }).join('');
    } catch (e) { showToast(e.message, 'error'); }
}

async function updateMinStock(productId, value) {
    try {
        await apiCall('/api/inventory/' + productId + '/min-stock', 'PUT', { min_stock: parseInt(value) || 0 });
        showToast(t('save_success'));
        loadLowStock();
    } catch (e) { showToast(e.message, 'error'); }
}

async function addStock(productId) {
    const qty = await requestQuantity(t('ask_quantity'), 1);
    if (qty === null) return;
    if (qty <= 0) return;
    try {
        await apiCall('/api/inventory/' + productId + '/add', 'POST', { quantity: qty });
        loadInventory(); loadLowStock(); showToast(t('stock_added'));
    } catch (e) { showToast(e.message, 'error'); }
}

async function openBox(productId) {
    const qty = await requestQuantity(t('ask_open_box_qty'), 1);
    if (qty === null) return;
    try {
        await apiCall('/api/inventory/' + productId + '/open', 'POST', { quantity: qty });
        loadInventory(); showToast(t('box_opened'));
    } catch (e) { showToast(e.message, 'error'); }
}

async function loadSellers() {
    try {
        const sellers = await apiCall('/api/sellers');
        const tbody = document.getElementById('sellersTable');
        tbody.innerHTML = sellers.map(s => `
            <tr>
                <td>${s.name}</td>
                <td>${s.pin}</td>
                <td>${s.active ? '✅' : '❌'}</td>
                <td>
                    <button class="btn btn-sm btn-primary" onclick='openSellerModal(${JSON.stringify(s)})'>${t('edit')}</button>
                    <button class="btn btn-sm btn-danger" onclick="deleteSeller(${s.id})">${t('delete')}</button>
                </td>
            </tr>
        `).join('');
    } catch (e) { showToast(e.message, 'error'); }
}

async function loadCustomers() {
    try {
        cachedCustomers = await apiCall('/api/customers');
        document.getElementById('customersTable').innerHTML = cachedCustomers.map(c => `
            <tr><td><strong>${c.name}</strong></td><td>${c.cpf || '-'}</td><td>${c.phone || '-'}</td><td>${c.cep || '-'}</td><td>${c.address || '-'}</td>
            <td><button class="btn btn-sm btn-primary" onclick="openCustomerModalById(${c.id})">${t('edit')}</button>
            <button class="btn btn-sm btn-danger" onclick="deleteCustomer(${c.id})">${t('delete')}</button></td></tr>
        `).join('') || `<tr><td colspan="6" class="sales-empty">${t('no_customers')}</td></tr>`;
    } catch (e) { showToast(e.message, 'error'); }
}

function openCustomerModalById(id) {
    openCustomerModal(cachedCustomers.find(customer => Number(customer.id) === Number(id)) || null);
}

function openCustomerModal(customer = null) {
    document.getElementById('customerModalTitle').textContent = t(customer ? 'edit' : 'add_customer');
    document.getElementById('customerId').value = customer?.id || '';
    document.getElementById('customerFormName').value = customer?.name || '';
    document.getElementById('customerFormCpf').value = customer?.cpf || '';
    document.getElementById('customerFormPhone').value = customer?.phone || '';
    document.getElementById('customerFormCep').value = customer?.cep || '';
    document.getElementById('customerFormAddress').value = customer?.address || '';
    document.getElementById('customerModal').classList.add('active');
}

async function saveCustomer() {
    const id = document.getElementById('customerId').value;
    const body = {
        name: document.getElementById('customerFormName').value.trim(),
        cpf: document.getElementById('customerFormCpf').value.trim(),
        phone: document.getElementById('customerFormPhone').value.trim(),
        cep: document.getElementById('customerFormCep').value.trim(),
        address: document.getElementById('customerFormAddress').value.trim()
    };
    if (!body.name) return showToast(t('customer_name_required'), 'error');
    try {
        await apiCall(id ? `/api/customers/${id}` : '/api/customers', id ? 'PUT' : 'POST', body);
        closeModal('customerModal'); loadCustomers(); showToast(t('save_success'));
    } catch (e) { showToast(e.message, 'error'); }
}

async function deleteCustomer(id) {
    if (!await confirmDialog(t('confirm_delete'))) return;
    try { await apiCall(`/api/customers/${id}`, 'DELETE'); loadCustomers(); showToast(t('delete_success')); }
    catch (e) { showToast(e.message, 'error'); }
}

function openSellerModal(seller = null) {
    document.getElementById('sellerModalTitle').textContent = seller ? t('edit') : t('add_seller');
    document.getElementById('sellerId').value = seller?.id || '';
    document.getElementById('sellerName').value = seller?.name || '';
    document.getElementById('sellerPin').value = seller?.pin || '';
    document.getElementById('sellerLanguage').value = seller?.language || 'pt';
    document.getElementById('sellerModal').classList.add('active');
}

async function saveSeller() {
    const id = document.getElementById('sellerId').value;
    const body = {
        name: document.getElementById('sellerName').value,
        pin: document.getElementById('sellerPin').value.trim(),
        language: document.getElementById('sellerLanguage').value
    };
    if (!/^\d{4,}$/.test(body.pin)) return showToast(t('pin_min_length'), 'error');
    try {
        if (id) await apiCall('/api/sellers/' + id, 'PUT', body);
        else await apiCall('/api/sellers', 'POST', body);
        closeModal('sellerModal'); loadSellers(); showToast(t('save_success'));
    } catch (e) { showToast(e.message, 'error'); }
}

async function deleteSeller(id) {
    if (!await confirmDialog(t('confirm_delete'))) return;
    try {
        await apiCall('/api/sellers/' + id, 'DELETE');
        await loadSellers(); showToast(t('deactivate_success'));
    } catch (e) { showToast(e.message, 'error'); }
}

async function loadSales() {
    try {
        cachedSales = await apiCall('/api/sales/all');
        const activeSales = cachedSales.filter(s => s.status !== 'cancelled');
        document.getElementById('ownerSalesCount').textContent = cachedSales.length;
        document.getElementById('ownerActiveSales').textContent = activeSales.length;
        document.getElementById('ownerSalesRevenue').textContent = 'R$ ' + activeSales.reduce((sum, sale) => sum + Number(sale.total || 0), 0).toFixed(2);
        filterSales();
    } catch (e) { showToast(e.message, 'error'); }
}

async function loadInvoiceRequestBadge() {
    if (!token) return;
    try {
        const result = await apiCall('/api/sales/nf-requests/count');
        const badge = document.getElementById('pendingInvoicesBadge');
        if (!badge) return;
        badge.textContent = result.count;
        badge.style.display = Number(result.count) > 0 ? 'inline-flex' : 'none';
    } catch (error) { console.error(error); }
}

async function loadInvoiceRequests() {
    const list = document.getElementById('invoiceRequestsList');
    if (!list) return;
    list.innerHTML = `<div class="card">${escapeHtml(t('loading') || 'Loading...')}</div>`;
    try {
        invoiceRequests = await apiCall('/api/sales/nf-requests');
        const statuses = invoiceRequests.map(sale => sale.nf_status || 'pending');
        document.getElementById('invoiceRequestsPending').textContent = statuses.filter(status => status === 'pending').length;
        document.getElementById('invoiceRequestsProcessing').textContent = statuses.filter(status => status === 'processing').length;
        document.getElementById('invoiceRequestsIssued').textContent = statuses.filter(status => status === 'issued').length;
        renderInvoiceRequestList();
        if (selectedInvoiceRequest && invoiceRequests.some(sale => Number(sale.id) === Number(selectedInvoiceRequest))) {
            renderInvoiceRequestDetails(invoiceRequests.find(sale => Number(sale.id) === Number(selectedInvoiceRequest)));
        } else {
            selectedInvoiceRequest = null;
            document.getElementById('invoiceRequestDetails').innerHTML = `<p>${escapeHtml(t('select_invoice_request') || 'Select a request.')}</p>`;
        }
        loadInvoiceRequestBadge();
    } catch (error) {
        list.innerHTML = `<div class="card">${escapeHtml(error.message)}</div>`;
    }
}

function renderInvoiceRequestList() {
    const list = document.getElementById('invoiceRequestsList');
    if (!list) return;
    const query = (document.getElementById('invoiceRequestSearch')?.value || '').trim().toLocaleLowerCase();
    const filtered = invoiceRequests.filter(sale =>
        `${sale.order_number || ''} ${sale.customer_name || ''} ${sale.customer_cpf || ''} ${sale.seller_name || ''}`.toLocaleLowerCase().includes(query)
    );
    list.innerHTML = filtered.map(sale => {
        const status = sale.nf_status || 'pending';
        const label = t(`invoice_${status}`) || status;
        const order = sale.order_number || `ST-${String(sale.id).padStart(6, '0')}`;
        const itemCount = (sale.items || []).reduce((sum, item) => sum + Number(item.quantity || 0), 0);
        return `<button class="invoice-request-card ${Number(selectedInvoiceRequest) === Number(sale.id) ? 'selected' : ''}" onclick="selectInvoiceRequest(${Number(sale.id)})">
            <span><strong>${escapeHtml(order)}</strong><em class="invoice-status invoice-status-${escapeHtml(status)}">${escapeHtml(label)}</em></span>
            <span>${escapeHtml(sale.customer_name || '-')} ? ${escapeHtml(sale.seller_name || '-')}</span>
            <span>${itemCount} ${escapeHtml(t('items_count'))} ? R$ ${Number(sale.total || 0).toFixed(2)}</span>
            <span>${new Date(sale.created_at).toLocaleString()}</span>
        </button>`;
    }).join('') || `<div class="card">${escapeHtml(t('no_invoice_requests') || 'No invoice requests.')}</div>`;
}

function selectInvoiceRequest(saleId) {
    selectedInvoiceRequest = saleId;
    const sale = invoiceRequests.find(item => Number(item.id) === Number(saleId));
    if (!sale) {
        showToast(t('invoice_request_not_found') || 'Invoice request not found', 'error');
        return;
    }
    renderInvoiceRequestDetails(sale);
    document.querySelectorAll('.invoice-request-card').forEach(card => card.classList.remove('selected'));
    document.querySelector(`.invoice-request-card[onclick="selectInvoiceRequest(${Number(saleId)})"]`)?.classList.add('selected');
}

function renderInvoiceRequestDetails(sale) {
    const order = sale.order_number || `ST-${String(sale.id).padStart(6, '0')}`;
    const invoice = sale.invoice || {
        status: sale.nf_status,
        nf_number: sale.nf_number,
        xml_url: sale.xml_url,
        error_message: sale.error_message
    };
    const paymentLabels = currentLang === 'ar'
        ? { dinheiro: '\u0646\u0642\u062f\u0627\u064b', cartao: '\u0628\u0637\u0627\u0642\u0629 \u0627\u0626\u062a\u0645\u0627\u0646', pix: 'PIX' }
        : currentLang === 'en'
            ? { dinheiro: 'Cash', cartao: 'Credit card', pix: 'PIX' }
            : { dinheiro: 'Dinheiro', cartao: 'Cr\u00e9dito', pix: 'PIX' };
    const items = sale.items || [];
    const itemsTotal = items.reduce((sum, item) => sum + Number(item.subtotal || Number(item.unit_price) * Number(item.quantity)), 0);
    const fee = Number(sale.credit_fee_amount) || 0;
    const freight = Number(sale.frete) || 0;
    const discount = Number(sale.discount_amount) || 0;
    const rows = items.map(item => `<tr>
        <td><strong>${escapeHtml(item.product_name || '-')}</strong>${item.product_category ? `<small class="sale-product-meta">${escapeHtml(item.product_category)}</small>` : ''}</td>
        <td>${escapeHtml(item.product_brand || '-')}</td>
        <td>${escapeHtml(item.product_barcode || '-')}</td>
        <td>${Number(item.quantity || 0)}</td>
        <td>R$ ${Number(item.unit_price || 0).toFixed(2)}</td>
        <td>${Number(item.discount_percent) > 0 ? `${Number(item.discount_percent).toFixed(1)}%` : '-'}</td>
        <td><strong>R$ ${Number(item.subtotal || 0).toFixed(2)}</strong></td>
    </tr>`).join('');
    const detail = document.getElementById('invoiceRequestDetails');
    detail.innerHTML = `
        <div class="invoice-detail-heading">
            <div><h3>${escapeHtml(order)}</h3><span class="invoice-status invoice-status-${escapeHtml(sale.nf_status || 'pending')}">${escapeHtml(t(`invoice_${sale.nf_status || 'pending'}`) || sale.nf_status || 'pending')}</span></div>
            <strong>R$ ${Number(sale.total || 0).toFixed(2)}</strong>
        </div>
        <div class="invoice-detail-grid">
            <div><small>${escapeHtml(t('seller'))}</small><strong>${escapeHtml(sale.seller_name || '-')}</strong></div>
            <div><small>${escapeHtml(t('customer'))}</small><strong>${escapeHtml(sale.customer_name || '-')}</strong></div>
            <div><small>CPF</small><strong>${escapeHtml(sale.customer_cpf || '-')}</strong></div>
            <div><small>${escapeHtml(t('phone'))}</small><strong>${escapeHtml(sale.customer_phone || '-')}</strong></div>
            <div><small>CEP</small><strong>${escapeHtml(sale.customer_cep || '-')}</strong></div>
            <div><small>${escapeHtml(t('date'))}</small><strong>${escapeHtml(new Date(sale.created_at).toLocaleString())}</strong></div>
            <div><small>${escapeHtml(t('sale_type'))}</small><strong>${escapeHtml(sale.sale_type === 'atacado' ? t('sale_wholesale') : t('sale_retail'))}</strong></div>
            <div><small>${escapeHtml(t('payment'))}</small><strong>${escapeHtml(paymentLabels[sale.payment_method] || sale.payment_method || '-')}${sale.payment_method === 'cartao' ? ` ? ${Number(sale.credit_installments || 1)}x` : ''}</strong></div>
            <div class="invoice-address"><small>${escapeHtml(t('address'))}</small><strong>${escapeHtml(sale.customer_address || '-')}</strong></div>
        </div>
        <h4 class="invoice-section-title">${escapeHtml(t('products_in_sale'))}</h4>
        <div class="invoice-items-wrap"><table class="invoice-items-table"><thead><tr>
            <th>${escapeHtml(t('product'))}</th><th>${escapeHtml(t('brand'))}</th><th>${escapeHtml(t('barcode'))}</th><th>${escapeHtml(t('quantity'))}</th><th>${escapeHtml(t('unit_price'))}</th><th>${escapeHtml(t('discount'))}</th><th>${escapeHtml(t('subtotal'))}</th>
        </tr></thead><tbody>${rows || `<tr><td colspan="7">${escapeHtml(t('no_products') || t('no_sales'))}</td></tr>`}</tbody></table></div>
        <div class="invoice-detail-totals">
            <div><span>${escapeHtml(t('products_total'))}</span><strong>R$ ${itemsTotal.toFixed(2)}</strong></div>
            ${discount > 0 ? `<div><span>${escapeHtml(t('discount'))}</span><strong>- R$ ${discount.toFixed(2)}</strong></div>` : ''}
            <div><span>${escapeHtml(t('frete'))}</span><strong>R$ ${freight.toFixed(2)}</strong></div>
            ${fee > 0 ? `<div><span>${escapeHtml(t('machine_fee_amount'))}</span><strong>R$ ${fee.toFixed(2)}</strong></div>` : ''}
            <div class="invoice-grand-total"><span>${escapeHtml(t('total'))}</span><strong>R$ ${Number(sale.total || 0).toFixed(2)}</strong></div>
        </div>
        <form class="invoice-edit-form" onsubmit="saveInvoiceRequest(event, ${Number(sale.id)})">
            <h4>${escapeHtml(t('invoice_edit_title') || t('invoice'))}</h4>
            <label>${escapeHtml(t('invoice_status') || 'Invoice status')}<select id="invoiceStatus"><option value="pending">${escapeHtml(t('invoice_pending') || 'Pending')}</option><option value="processing">${escapeHtml(t('invoice_processing') || 'Processing')}</option><option value="issued">${escapeHtml(t('invoice_issued') || 'Issued')}</option><option value="rejected">${escapeHtml(t('invoice_rejected') || 'Rejected')}</option></select></label>
            <label>${escapeHtml(t('invoice_number') || 'Nota Fiscal number')}<input id="invoiceNumber" value="${escapeHtml(invoice.nf_number || '')}" maxlength="100"></label>
            <label>${escapeHtml(t('invoice_danfe_xml_url') || 'DANFE / XML link')}<input id="invoiceXmlUrl" type="url" value="${escapeHtml(invoice.xml_url || '')}" placeholder="https://..."></label>
            <label>${escapeHtml(t('invoice_error') || 'Notes')}<textarea id="invoiceError" rows="2">${escapeHtml(invoice.error_message || '')}</textarea></label>
            <button class="btn btn-primary" style="width:auto" type="submit">${escapeHtml(t('save_invoice') || 'Save invoice details')}</button>
        </form>`;
    const statusSelect = document.getElementById('invoiceStatus');
    statusSelect.value = invoice.status || sale.nf_status || 'pending';
}

async function saveInvoiceRequest(event, saleId) {
    event.preventDefault();
    try {
        await apiCall(`/api/sales/${saleId}/invoice`, 'POST', {
            status: document.getElementById('invoiceStatus').value,
            nf_number: document.getElementById('invoiceNumber').value,
            xml_url: document.getElementById('invoiceXmlUrl').value,
            error_message: document.getElementById('invoiceError').value
        });
        showToast(t('invoice_saved') || 'Invoice details saved');
        await loadInvoiceRequests();
        await loadSales();
    } catch (error) { showToast(error.message, 'error'); }
}

function filterSales() {
        const query = (document.getElementById('salesSearch')?.value || '').trim().toLocaleLowerCase();
        const status = document.getElementById('salesStatusFilter')?.value || 'all';
        const tbody = document.getElementById('salesTable');
        const sales = cachedSales.filter(s => {
            const matchesStatus = status === 'all' || (s.status === 'cancelled' ? 'cancelled' : 'active') === status;
            const haystack = `${s.order_number || ''} ${s.customer_name || ''} ${s.seller_name || ''}`.toLocaleLowerCase();
            return matchesStatus && haystack.includes(query);
        });
        tbody.innerHTML = sales.map(s => {
            const isCancelled = s.status === 'cancelled';
            const orderNumber = s.order_number || `ST-${String(s.id).padStart(6, '0')}`;
            const statusLabel = isCancelled ? `<span style="color:#E53935;font-weight:600">${t('cancelled')}</span>` : `<span style="color:#4CAF50;font-weight:600">${t('active')}</span>`;
            const cancelBtn = isCancelled ? '' : `<button class="btn btn-sm btn-danger" onclick="cancelSale(${s.id})">${t('cancel')}</button>`;
            return `
                <tr style="${isCancelled ? 'opacity:0.6' : ''}">
                    <td>${escapeHtml(orderNumber)}${s.nf_requested ? `<br><span class="sales-invoice-badge ${s.nf_status === 'issued' ? 'issued' : ''}">${escapeHtml(t(s.nf_status === 'issued' ? 'invoice_issued' : 'invoice_request_badge') || 'Nota Fiscal')}</span>` : ''}</td>
                    <td><strong>${s.seller_name}</strong></td>
                    <td>${s.customer_name || '-'}</td>
                    <td><strong>${s.total_items}</strong></td>
                    <td class="sales-amount" style="${isCancelled ? 'text-decoration:line-through' : ''}">R$ ${Number(s.total).toFixed(2)}</td>
                    <td>${new Date(s.created_at).toLocaleString()}</td>
                    <td>${statusLabel}</td>
                    <td>
                        <button class="btn btn-sm btn-primary" onclick="viewSaleDetails(${s.id})">${t('view_details')}</button>
                        ${cancelBtn}
                    </td>
                </tr>
            `;
        }).join('') || `<tr><td colspan="8" class="sales-empty">${t('no_sales')}</td></tr>`;
}

async function cancelSale(saleId) {
    if (!await confirmDialog(t('confirm_cancel_sale'))) return;
    try {
        await apiCall('/api/sales/' + saleId + '/cancel', 'POST');
        showToast(t('cancel_sale_success'));
        loadSales(); loadDashboard(); loadProducts(); loadLowStock();
    } catch (e) { showToast(e.message, 'error'); }
}

async function viewSaleDetails(saleId) {
    try {
        const sale = await apiCall('/api/sales/' + saleId);
        const summary = cachedSales.find(item => Number(item.id) === Number(saleId));
        if (summary) sale.seller_name = summary.seller_name;
        const orderNumber = sale.order_number || `ST-${String(sale.id).padStart(6, '0')}`;
        const isCancelled = sale.status === 'cancelled';
        const saleTypeLabel = sale.sale_type === 'atacado' ? t('sale_wholesale') : t('sale_retail');
        const paymentLabels = currentLang === 'ar'
            ? { dinheiro: '\u0646\u0642\u062f\u0627\u064b', cartao: '\u0628\u0637\u0627\u0642\u0629 \u0627\u0626\u062a\u0645\u0627\u0646', pix: 'PIX' }
            : currentLang === 'en'
                ? { dinheiro: 'Cash', cartao: 'Credit card', pix: 'PIX' }
                : { dinheiro: 'Dinheiro', cartao: 'Cr\u00e9dito', pix: 'PIX' };
        const productsTotal = (sale.items || []).reduce((sum, item) => sum + Number(item.subtotal || Number(item.unit_price) * Number(item.quantity)), 0);
        const creditFee = Number(sale.credit_fee_amount) || 0;
        const discount = Number(sale.discount_amount) || 0;
        document.getElementById('saleDetailsInfo').innerHTML = `
            <div class="sale-detail-store">${escapeHtml(storeName)}</div>
            <div class="sale-detail-heading"><strong>${escapeHtml(orderNumber)}</strong><div class="sale-detail-badges"><span class="sale-type-badge">${escapeHtml(saleTypeLabel)}</span><span class="sale-status ${isCancelled ? 'is-cancelled' : 'is-active'}">${escapeHtml(isCancelled ? t('cancelled') : t('active'))}</span></div></div>
            <div class="sale-detail-grid">
                <div><span>${escapeHtml(t('seller'))}</span><strong>${escapeHtml(sale.seller_name || '-')}</strong></div>
                <div><span>${escapeHtml(t('customer'))}</span><strong>${escapeHtml(sale.customer_name || '-')}</strong></div>
                <div><span>CPF</span><strong>${escapeHtml(sale.customer_cpf || '-')}</strong></div>
                <div><span>${escapeHtml(t('phone'))}</span><strong>${escapeHtml(sale.customer_phone || '-')}</strong></div>
                <div><span>CEP</span><strong>${escapeHtml(sale.customer_cep || '-')}</strong></div>
                <div><span>${escapeHtml(t('address'))}</span><strong>${escapeHtml(sale.customer_address || '-')}</strong></div>
                <div><span>${escapeHtml(t('date'))}</span><strong>${escapeHtml(new Date(sale.created_at).toLocaleString())}</strong></div>
                <div><span>${escapeHtml(t('sale_type'))}</span><strong>${escapeHtml(saleTypeLabel)}</strong></div>
                <div><span>${escapeHtml(t('payment'))}</span><strong>${escapeHtml(paymentLabels[sale.payment_method] || sale.payment_method || '-')}</strong></div>
                ${sale.payment_method === 'cartao' ? `<div><span>${escapeHtml(t('credit_installments'))}</span><strong>${Number(sale.credit_installments) || 1}x</strong></div>` : ''}
                ${sale.nf_requested ? `<div><span>Nota Fiscal</span><strong>${escapeHtml(t(sale.nf_status === 'issued' ? 'invoice_issued' : 'invoice_request_badge'))}</strong></div>` : ''}
            </div>`;
        document.getElementById('saleDetailsTable').innerHTML = (sale.items || []).map(item => `
            <tr>
                <td><strong>${escapeHtml(item.product_name || '-')}</strong>${item.product_category ? `<small class="sale-product-meta">${escapeHtml(item.product_category)}</small>` : ''}</td>
                <td>${escapeHtml(item.product_brand || '-')}</td>
                <td>${escapeHtml(item.product_barcode || '-')}</td>
                <td>${Number(item.quantity)}</td>
                <td>R$ ${Number(item.unit_price).toFixed(2)}</td>
                <td>${Number(item.discount_percent) > 0 ? `${Number(item.discount_percent).toFixed(1)}%` : '-'}</td>
                <td><strong>R$ ${Number(item.subtotal).toFixed(2)}</strong></td>
            </tr>`).join('');
        document.getElementById('saleDetailsTotals').innerHTML = `
            <div><span>${escapeHtml(t('products_total'))}</span><strong>R$ ${productsTotal.toFixed(2)}</strong></div>
            ${discount > 0 ? `<div><span>${escapeHtml(t('discount'))}</span><strong>- R$ ${discount.toFixed(2)}</strong></div>` : ''}
            <div><span>${escapeHtml(t('frete'))}</span><strong>R$ ${Number(sale.frete || 0).toFixed(2)}</strong></div>
            ${creditFee > 0 ? `<div><span>${escapeHtml(t('machine_fee_amount'))}</span><strong>R$ ${creditFee.toFixed(2)}</strong></div>` : ''}
            <div class="sale-total-line"><span>${escapeHtml(t('total'))}</span><strong>R$ ${Number(sale.total).toFixed(2)}</strong></div>
            ${sale.payment_method === 'cartao' ? `<small>${escapeHtml(t('machine_fee_notice'))}</small>` : ''}`;
        document.querySelector('#saleDetailsModal h3').textContent = t('sale_details');
        document.getElementById('saleDetailsModal').classList.add('active');
        restoreSaleDetailsSize();
    } catch (error) { showToast(error.message, 'error'); }
}

async function loadReports() {
    try {
        const monthInput = document.getElementById('reportMonthInput');
        if (!monthInput.value) monthInput.value = new Date().toISOString().slice(0, 7);
        const r = await apiCall(`/api/sales/report/summary?month=${encodeURIComponent(monthInput.value)}`);
        const [year, month] = monthInput.value.split('-').map(Number);
        document.getElementById('reportMonthPrint').textContent = new Date(year, month - 1, 1).toLocaleDateString(currentLang === 'ar' ? 'ar' : currentLang === 'en' ? 'en' : 'pt-BR', { month: 'long', year: 'numeric' });
        document.getElementById('reportToday').textContent = 'R$ ' + r.today.total.toFixed(2);
        document.getElementById('reportWeek').textContent = 'R$ ' + r.week.total.toFixed(2);
        document.getElementById('reportMonth').textContent = 'R$ ' + r.month.total.toFixed(2);
        document.getElementById('reportMonthCount').textContent = r.month.count;
        document.getElementById('reportCancelled').textContent = 'R$ ' + Number(r.cancelledSales.total).toFixed(2);
        const estimatedProfit = r.productPerformance.reduce((sum, product) => sum + Number(product.estimated_profit || 0), 0);
        document.getElementById('reportProfit').textContent = 'R$ ' + estimatedProfit.toFixed(2);
        const money = value => `R$ ${Number(value || 0).toFixed(2)}`;
        const dateLabel = value => value ? new Date(`${value}T00:00:00`).toLocaleDateString() : '-';
        const setRows = (id, rows, render, colspan = 8) => {
            document.getElementById(id).innerHTML = rows.length
                ? rows.map(row => `<tr>${render(row)}</tr>`).join('')
                : `<tr><td colspan="${colspan}" class="sales-empty">${escapeHtml(t('no_sales_month'))}</td></tr>`;
        };
        document.getElementById('monthlySalesTable').innerHTML = r.dailySales.length
            ? r.dailySales.map(day => `<tr><td>${new Date(`${day.date}T00:00:00`).toLocaleDateString()}</td><td>${day.count}</td><td>R$ ${Number(day.total).toFixed(2)}</td></tr>`).join('')
            : `<tr><td colspan="3" class="sales-empty">${escapeHtml(t('no_sales_month'))}</td></tr>`;
        const tbody = document.getElementById('topProductsTable');
        tbody.innerHTML = r.topProducts.map(p => `
            <tr><td>${escapeHtml(p.name)}</td><td>${p.qty}</td><td>R$ ${Number(p.revenue).toFixed(2)}</td></tr>
        `).join('') || `<tr><td colspan="3" class="sales-empty">${escapeHtml(t('no_sales_month'))}</td></tr>`;
        setRows('monthlyRegisterTable', r.saleRegister, sale => `<td>${dateLabel(sale.date)}</td><td>${escapeHtml(sale.order_number || '-')}</td><td>${escapeHtml(sale.customer_name || '-')}</td><td>${escapeHtml(sale.seller_name || '-')}</td><td>${escapeHtml(sale.sale_type === 'atacado' ? t('sale_wholesale') : t('sale_retail'))}</td><td>${escapeHtml(sale.payment_method || '-')}</td><td>${money(sale.total)}</td><td>${escapeHtml(t(sale.status === 'cancelled' ? 'cancelled' : 'active'))}</td>`);
        setRows('monthlySellerTable', r.salesBySeller, row => `<td>${escapeHtml(row.name)}</td><td>${row.count}</td><td>${money(row.total)}</td>`, 3);
        const paymentName = method => method === 'dinheiro' ? (currentLang === 'ar' ? 'نقداً' : currentLang === 'en' ? 'Cash' : 'Dinheiro') : method === 'cartao' ? (currentLang === 'ar' ? 'بطاقة' : currentLang === 'en' ? 'Credit card' : 'Cartão') : method === 'pix' ? 'PIX' : method;
        setRows('monthlyPaymentTable', r.salesByPayment, row => `<td>${escapeHtml(paymentName(row.method))}</td><td>${row.count}</td><td>${money(row.total)}</td>`, 3);
        setRows('monthlyTypeTable', r.salesByType, row => `<td>${escapeHtml(row.type === 'atacado' ? t('sale_wholesale') : t('sale_retail'))}</td><td>${row.count}</td><td>${money(row.total)}</td>`, 3);
        setRows('monthlyProductTable', r.productPerformance, row => `<td>${escapeHtml([row.name, row.brand].filter(Boolean).join(' · '))}</td><td>${row.qty}</td><td>${money(row.revenue)}</td><td>${money(row.estimated_cost)}</td><td>${money(row.estimated_profit)}</td>`, 5);
        const movementName = type => t(({ in: 'movement_in', out: 'movement_out', open: 'movement_open', adjust: 'movement_adjust' })[type] || type);
        setRows('monthlyMovementTable', r.inventoryMovements, row => `<td>${escapeHtml(movementName(row.type))}</td><td>${row.operations}</td><td>${row.quantity}</td>`, 3);
        setRows('monthlyOpenTable', r.openBoxMovements, row => `<td>${dateLabel(row.date)}</td><td>${escapeHtml([row.name, row.brand].filter(Boolean).join(' · '))}</td><td>${row.quantity}</td><td>${escapeHtml(row.reason || '-')}</td>`, 4);
        setRows('monthlyStockTable', r.stockSnapshot, row => `<td>${escapeHtml([row.name, row.brand].filter(Boolean).join(' · '))}</td><td>${row.quantity_full}</td><td>${row.quantity_open}</td><td>${money(row.estimated_stock_cost)}</td>`, 4);
        setRows('monthlyClosingTable', r.cashClosings, row => `<td>${dateLabel(row.closing_date)}</td><td>${money(row.total_sales)}</td><td>${money(row.total_cancelled)}</td><td>${escapeHtml(`${paymentName('dinheiro')}: ${money(row.total_cash)} · ${paymentName('cartao')}: ${money(row.total_card)} · PIX: ${money(row.total_pix)}`)}</td><td>${money(row.difference)}</td>`, 5);
    } catch (e) { showToast(e.message, 'error'); }
}

// ============ إغلاق الصندوق ============
function loadCashClosingPage() {
    const dateInput = document.getElementById('closingDate');
    if (!dateInput.value) dateInput.value = new Date().toISOString().slice(0, 10);
    loadCashSummary();
    loadCashHistory();
}

async function loadCashSummary() {
    const date = document.getElementById('closingDate').value;
    try {
        const data = await apiCall('/api/cash-closing/summary?date=' + date);
        currentCashSummary = data;
        document.getElementById('cashTotalSales').textContent = 'R$ ' + data.total_sales.toFixed(2);
        document.getElementById('cashCount').textContent = data.sales_count;
        document.getElementById('cashCancelled').textContent = 'R$ ' + data.total_cancelled.toFixed(2);
        const paymentLabels = { dinheiro: 'Dinheiro', cartao: 'Crédito', pix: 'PIX' };
        const paymentTable = document.getElementById('cashPaymentTable');
        paymentTable.innerHTML = data.by_payment.length === 0
            ? `<tr><td colspan="3" style="text-align:center;color:#999">${t('no_sales')}</td></tr>`
            : data.by_payment.map(p => `
                <tr><td>${paymentLabels[p.payment_method] || p.payment_method}</td><td>${p.count}</td><td>R$ ${p.total.toFixed(2)}</td></tr>
            `).join('');
        const sellerTable = document.getElementById('cashSellerTable');
        sellerTable.innerHTML = data.by_seller.length === 0
            ? `<tr><td colspan="3" style="text-align:center;color:#999">${t('no_sales')}</td></tr>`
            : data.by_seller.map(s => `
                <tr><td>${s.name}</td><td>${s.count}</td><td>R$ ${s.total.toFixed(2)}</td></tr>
            `).join('');
        document.getElementById('expectedCash').value = 'R$ ' + data.expected_cash.toFixed(2);
        document.getElementById('expectedCash').dataset.value = data.expected_cash;
        if (data.existing_closing) {
            document.getElementById('countedCash').value = data.existing_closing.counted_cash;
            document.getElementById('cashNotes').value = data.existing_closing.notes || '';
            document.getElementById('countedCash').disabled = true;
            document.getElementById('cashNotes').disabled = true;
            document.getElementById('closeCashBtn').disabled = true;
            document.getElementById('closeCashBtn').textContent = t('already_closed_btn');
        } else {
            document.getElementById('countedCash').disabled = false;
            document.getElementById('cashNotes').disabled = false;
            document.getElementById('closeCashBtn').disabled = false;
            document.getElementById('closeCashBtn').textContent = t('close_cash');
            document.getElementById('countedCash').value = 0;
            document.getElementById('cashNotes').value = '';
        }
        calcDifference();
    } catch (e) { showToast(e.message, 'error'); }
}

function calcDifference() {
    const expected = parseFloat(document.getElementById('expectedCash').dataset.value) || 0;
    const counted = parseFloat(document.getElementById('countedCash').value) || 0;
    const diff = counted - expected;
    const el = document.getElementById('cashDifference');
    el.value = 'R$ ' + diff.toFixed(2);
    el.style.color = Math.abs(diff) < 0.01 ? '#4CAF50' : (diff > 0 ? '#4CAF50' : '#E53935');
}

async function closeCashRegister() {
    const date = document.getElementById('closingDate').value;
    if (!await confirmDialog(t('confirm_close_cash'))) return;
    try {
        await apiCall('/api/cash-closing/close', 'POST', {
            closing_date: date,
            counted_cash: parseFloat(document.getElementById('countedCash').value) || 0,
            notes: document.getElementById('cashNotes').value
        });
        showToast(t('cash_closed_success'));
        loadCashSummary();
        loadCashHistory();
    } catch (e) {
        if (e.message.includes('already_closed')) showToast(t('already_closed'), 'error');
        else showToast(e.message, 'error');
    }
}

async function loadCashHistory() {
    try {
        const history = await apiCall('/api/cash-closing/history');
        const tbody = document.getElementById('cashHistoryTable');
        if (history.length === 0) {
            tbody.innerHTML = `<tr><td colspan="3" style="text-align:center;color:#999">${t('no_history')}</td></tr>`;
            return;
        }
        tbody.innerHTML = history.map(c => `
            <tr>
                <td>${c.closing_date}</td>
                <td>R$ ${c.total_sales.toFixed(2)}</td>
                <td style="color:${Math.abs(c.difference) < 0.01 ? '#4CAF50' : '#E53935'};font-weight:600">
                    ${c.difference >= 0 ? '+' : ''}R$ ${c.difference.toFixed(2)}
                </td>
            </tr>
        `).join('');
    } catch (e) { showToast(e.message, 'error'); }
}

function printCashReport() {
    if (!currentCashSummary) { showToast('Load summary first', 'error'); return; }
    const data = currentCashSummary;
    const paymentLabels = { dinheiro: 'Dinheiro', cartao: 'Crédito', pix: 'PIX' };
    const counted = parseFloat(document.getElementById('countedCash').value) || 0;
    const diff = counted - data.expected_cash;
    const notes = document.getElementById('cashNotes').value;
    const w = window.open('', '_blank', 'width=800,height=900');
    w.document.write(`
        <html><head><title>${escapeHtml(storeName)} - Fechamento de Caixa - ${data.date}</title>
        <style>
            body { font-family: Arial, sans-serif; padding: 30px; max-width: 700px; margin: 0 auto; color: #222; }
            body::before { content: "SamTech"; position: fixed; top: 50%; left: 50%; width: 100%; text-align: center; transform: translate(-50%, -50%) rotate(-18deg); color: rgba(139,94,60,.08); font: 800 clamp(38px, 9vw, 62px)/1 Arial,sans-serif; letter-spacing: .08em; white-space: nowrap; pointer-events: none; z-index: 0; }
            body > * { position: relative; z-index: 1; }
            h1 { text-align: center; color: #8B5E3C; font-size: 22px; margin-bottom: 4px; }
            .subtitle { text-align: center; color: #666; font-size: 13px; margin-bottom: 20px; }
            h2 { font-size: 15px; color: #8B5E3C; margin: 20px 0 10px; border-bottom: 2px solid #8B5E3C; padding-bottom: 4px; }
            table { width: 100%; border-collapse: collapse; margin-bottom: 16px; }
            th, td { padding: 8px 10px; text-align: left; border-bottom: 1px solid #ddd; font-size: 13px; }
            th { background: #FAF6F2; font-weight: 600; }
            .box { background: #FAF6F2; padding: 16px; border-radius: 8px; margin: 16px 0; }
            .box-row { display: flex; justify-content: space-between; padding: 6px 0; font-size: 14px; }
            .box-row.total { font-size: 16px; font-weight: 700; border-top: 1px solid #999; padding-top: 10px; margin-top: 6px; }
            .diff-pos { color: #4CAF50; font-weight: 700; }
            .diff-neg { color: #E53935; font-weight: 700; }
            .footer { text-align: center; color: #666; font-size: 12px; margin-top: 30px; }
        </style>
        </head><body>
        <h1>${escapeHtml(storeName)}</h1>
        <p class="subtitle">Fechamento de Caixa - ${data.date}</p>
        <div class="box">
            <div class="box-row"><span>Vendas Realizadas:</span><span>${data.sales_count}</span></div>
            <div class="box-row"><span>Vendas Canceladas:</span><span>${data.cancelled_count}</span></div>
            <div class="box-row total"><span>TOTAL DE VENDAS:</span><span>R$ ${data.total_sales.toFixed(2)}</span></div>
        </div>
        <h2>Por Forma de Pagamento</h2>
        <table><thead><tr><th>Forma</th><th>Qtd.</th><th>Total</th></tr></thead>
        <tbody>${data.by_payment.map(p => `<tr><td>${paymentLabels[p.payment_method] || p.payment_method}</td><td>${p.count}</td><td>R$ ${p.total.toFixed(2)}</td></tr>`).join('')}</tbody></table>
        <h2>Por Vendedor</h2>
        <table><thead><tr><th>Vendedor</th><th>Qtd.</th><th>Total</th></tr></thead>
        <tbody>${data.by_seller.map(s => `<tr><td>${s.name}</td><td>${s.count}</td><td>R$ ${s.total.toFixed(2)}</td></tr>`).join('')}</tbody></table>
        <h2>Conferência de Dinheiro</h2>
        <div class="box">
            <div class="box-row"><span>Dinheiro Esperado:</span><span>R$ ${data.expected_cash.toFixed(2)}</span></div>
            <div class="box-row"><span>Dinheiro Contado:</span><span>R$ ${counted.toFixed(2)}</span></div>
            <div class="box-row total"><span>Diferença:</span><span class="${Math.abs(diff) < 0.01 ? '' : (diff > 0 ? 'diff-pos' : 'diff-neg')}">${diff >= 0 ? '+' : ''}R$ ${diff.toFixed(2)}</span></div>
        </div>
        ${notes ? `<h2>Observações</h2><p>${notes}</p>` : ''}
        <p class="footer">Documento gerado em ${new Date().toLocaleString()}</p>
        </body></html>
    `);
    w.document.close();
    w.focus();
    setTimeout(() => { w.print(); }, 500);
}

async function loadSettings() {
    try {
        const store = await apiCall('/api/settings/store');
        document.getElementById('settingStoreName').value = store.name || '';
        applyStoreName(store.name);
        document.getElementById('settingLanguage').value = store.language || 'pt';
        document.getElementById('settingNfEnabled').checked = !!store.nf_enabled;
        const owner = await apiCall('/api/auth/account');
        document.getElementById('ownerEmail').value = owner.email || '';
        document.getElementById('ownerNewPassword').value = '';
        document.getElementById('ownerConfirmPassword').value = '';
        document.getElementById('ownerCurrentPassword').value = '';
    } catch (e) { showToast(e.message, 'error'); }
}

async function loadMobileConnect() {
    const status = document.getElementById('mobileConnectStatus');
    const container = document.getElementById('mobileConnectCodes');
    if (!status || !container) return;
    status.textContent = t('mobile_connect_loading');
    container.innerHTML = '';
    try {
        const result = await apiCall('/api/settings/mobile-connect');
        const codes = Array.isArray(result.codes) ? result.codes : [];
        if (!codes.length) {
            status.textContent = t('mobile_connect_no_address');
            return;
        }
        status.textContent = t('mobile_connect_scan');
        codes.forEach((item) => {
            if (!item || !item.qr || !item.url) return;
            const card = document.createElement('div');
            card.className = 'mobile-connect-code';
            const image = document.createElement('img');
            image.src = item.qr;
            image.alt = `${t('mobile_connect_qr_alt')} ${item.address}`;
            const address = document.createElement('code');
            address.textContent = item.url;
            card.append(image, address);
            container.append(card);
        });
    } catch (error) {
        console.error('Unable to load seller app QR codes:', error);
        const errorLabel = error.code ? (t(error.code) !== error.code ? t(error.code) : error.code) : error.message;
        status.textContent = `${t('mobile_connect_error')} ${error.details || errorLabel || ''}`.trim();
    }
}

async function saveSettings() {
    try {
        await apiCall('/api/settings/store', 'PUT', {
            name: document.getElementById('settingStoreName').value,
            language: document.getElementById('settingLanguage').value,
            nf_enabled: document.getElementById('settingNfEnabled').checked
        });
        applyStoreName(document.getElementById('settingStoreName').value);
        showToast(t('settings_saved'));
    } catch (e) { showToast(e.message, 'error'); }
}

async function saveOwnerAccount() {
    const email = document.getElementById('ownerEmail').value.trim();
    const newPassword = document.getElementById('ownerNewPassword').value;
    const confirmPassword = document.getElementById('ownerConfirmPassword').value;
    const currentPassword = document.getElementById('ownerCurrentPassword').value;

    if (!currentPassword) {
        showToast(t('current_password_required'), 'error');
        return;
    }
    if (newPassword && newPassword !== confirmPassword) {
        showToast(t('passwords_mismatch'), 'error');
        return;
    }

    try {
        const result = await apiCall('/api/auth/account', 'PUT', {
            email,
            newPassword: newPassword || null,
            currentPassword
        });
        document.getElementById('ownerEmail').value = result.email;
        document.getElementById('ownerNewPassword').value = '';
        document.getElementById('ownerConfirmPassword').value = '';
        document.getElementById('ownerCurrentPassword').value = '';
        showToast(t('account_saved'));
    } catch (e) { showToast(e.message, 'error'); }
}

async function backupDatabase() {
    try {
        const result = await apiCall('/api/settings/backup', 'POST');
        showToast(t('backup_success') + ': ' + result.backup);
    } catch (e) { showToast(e.message, 'error'); }
}

function restoreDatabase() { document.getElementById('restoreFile').click(); }

async function performRestore(input) {
    if (!input.files || !input.files[0]) return;
    const file = input.files[0];
    if (!await confirmDialog(t('confirm_restore'))) { input.value = ''; return; }
    try {
        const arrayBuffer = await file.arrayBuffer();
        const res = await fetch('/api/settings/restore', {
            method: 'POST',
            headers: { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/octet-stream' },
            body: arrayBuffer
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Restore failed');
        showToast(t('restore_success'));
        setTimeout(() => window.location.reload(), 2000);
    } catch (e) { showToast(e.message, 'error'); }
    input.value = '';
}

function saveSaleDetailsSize() {
    const modal = document.querySelector('#saleDetailsModal .sale-details-modal');
    if (!modal || !document.getElementById('saleDetailsModal').classList.contains('active')) return;
    const rect = modal.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
        localStorage.setItem('saleDetailsModalSize', JSON.stringify({ width: rect.width, height: rect.height }));
    }
}

function restoreSaleDetailsSize() {
    const modal = document.querySelector('#saleDetailsModal .sale-details-modal');
    if (!modal) return;
    try {
        const size = JSON.parse(localStorage.getItem('saleDetailsModalSize') || 'null');
        if (size && Number.isFinite(size.width) && Number.isFinite(size.height)) {
            modal.style.width = `${size.width}px`;
            modal.style.height = `${size.height}px`;
        }
    } catch (error) {}
}

document.addEventListener('pointerup', saveSaleDetailsSize);

function printSaleDetails() {
    document.body.classList.add('print-sale-details');
    window.addEventListener('afterprint', () => document.body.classList.remove('print-sale-details'), { once: true });
    window.print();
}

function printMonthlyReport() {
    document.body.classList.add('print-monthly-report');
    window.addEventListener('afterprint', () => document.body.classList.remove('print-monthly-report'), { once: true });
    window.print();
}

function closeModal(id) { document.getElementById(id).classList.remove('active'); }

document.addEventListener('DOMContentLoaded', async () => {
    const activated = await checkActivation();
    if (!activated) return;
    if (token) showApp();
    else document.getElementById('loginScreen').style.display = 'flex';
});
